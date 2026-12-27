import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

// 사용자 .env와 개발 API 프록시를 사용하지 않는다. E2E의 page.route만 응답을 제공한다.
const require = createRequire(new URL("../../apps/web-ui/package.json", import.meta.url));
const { createServer } = await import(pathToFileURL(require.resolve("vite")));
const server = await createServer({
  envFile: false,
  plugins: [{
    name: "daylo-qa-local",
    configResolved(config) {
      config.server.proxy = undefined;
    },
  }],
  server: { host: "127.0.0.1", port: process.env.DAYLO_QA_MODE === "ui" ? 4176 : 4175, strictPort: true },
});
await server.listen();
