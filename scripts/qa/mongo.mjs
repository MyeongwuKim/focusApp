import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";

const run = promisify(execFile);
const host = "127.0.0.1";
const replicaSet = "daylo-test-rs";

async function freePort() {
  const probe = createServer().listen(0, host);
  await once(probe, "listening");
  const { port } = probe.address();
  await new Promise(resolve => probe.close(resolve));
  return port;
}

/** 실행마다 새 로컬 replica set을 만든다. 기존 MongoDB URL이나 데이터 디렉터리는 사용하지 않는다. */
export async function startMongo() {
  const port = await freePort();
  const id = randomUUID();
  const url = `mongodb://${host}:${port}/daylo_test_${id}?replicaSet=${replicaSet}`;
  const docker = process.env.DAYLO_QA_MONGO === "docker";
  const directory = docker ? null : await mkdtemp(join(tmpdir(), "daylo-test-"));
  let container;
  let child;
  let stopped;
  let startupError;

  async function cleanup() {
    if (container) await run("docker", ["stop", "--time", "10", container], { timeout: 20000 });
    if (child?.pid && child.exitCode === null && !child.signalCode) {
      const exited = once(child, "exit");
      child.kill("SIGTERM");
      const timer = setTimeout(() => child.kill("SIGKILL"), 15000);
      try { await exited; } finally { clearTimeout(timer); }
    }
    if (directory) await rm(directory, { recursive: true, force: true });
  }
  const stop = () => stopped ??= cleanup();

  try {
    const args = ["--port", String(port), "--replSet", replicaSet, "--wiredTigerCacheSizeGB", "0.25"];
    if (docker) {
      const result = await run("docker", ["run", "--rm", "-d", "--name", "daylo-test-" + id,
        "-p", `${host}:${port}:${port}`, "mongo:7.0", "--bind_ip_all", ...args], { timeout: 180000 });
      container = result.stdout.trim();
    } else {
      child = spawn("mongod", [...args, "--bind_ip", host, "--nounixsocket", "--dbpath", directory],
        { stdio: ["ignore", "ignore", "inherit"] });
      child.on("error", error => { startupError = error; });
    }

    // 로컬 포트 할당 경합 시 기존 인스턴스에 rs.initiate를 실행하지 않도록 PID부터 확인한다.
    const init = `
      ${docker ? "" : "if (String(db.serverStatus().pid) !== '" + child.pid + "') quit(42);"}
      if (db.hello().setName !== "${replicaSet}") {
        assert.commandWorked(rs.initiate({_id:"${replicaSet}", members:[{_id:0,host:"${host}:${port}"}]}));
      }
      for (let i=0; i<80; i++) {
        if (db.hello().isWritablePrimary && db.hello().setName === "${replicaSet}") quit(0);
        sleep(100);
      }
      quit(43);
    `;
    const shell = ["--norc", "--quiet", `mongodb://${host}:${port}/admin?directConnection=true&serverSelectionTimeoutMS=1000`, "--eval", init];
    for (let attempt = 1; ; attempt++) {
      try {
        await run(docker ? "docker" : "mongosh", docker ? ["exec", container, "mongosh", ...shell] : shell,
          { timeout: 15000, env: { ...process.env, MONGOSH_DISABLE_TELEMETRY: "1" } });
        break;
      } catch (error) {
        if (startupError) throw startupError;
        if (attempt >= 8 || error.code === 42 || error.code === "ENOENT" || child?.exitCode != null) throw error;
        await delay(400);
      }
    }
    if (child && (child.exitCode !== null || child.signalCode)) throw new Error("QA MongoDB exited");
    await run("pnpm", ["-C", "apps/api", "exec", "prisma", "db", "push", "--skip-generate"], {
      timeout: 60000, env: { ...process.env, DATABASE_URL: url },
    });
    return { url, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}
