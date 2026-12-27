import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PlanningService } from "./planning.service.js";
import { CarryRepository } from "../carry/carry.repository.js";

const url = process.env.DAYLO_TEST_MONGO_URL;
const local = !!url && /^mongodb:\/\/127\.0\.0\.1:\d+\/daylo_test_[a-zA-Z0-9_-]+\?replicaSet=daylo-test-rs$/.test(url);
describe.runIf(local)("일정 조정 격리 MongoDB", () => {
  let db: PrismaClient;
  const zone = "Asia/Seoul";
  const dateKey = "2098-12-30";
  beforeAll(async () => {
    db = new PrismaClient({ datasourceUrl:url! });
    for (const [collection,key] of [["DailyLog", { userId:1,dateKey:1 }],["ThoughtQuota", { userId:1 }]] as const) {
      await db.$runCommandRaw({ createIndexes:collection,indexes:[{key, name: collection === "DailyLog" ? "DailyLog_userId_dateKey_key" : "ThoughtQuota_userId_key", unique:true}] });
    }
  });
  afterAll(async () => { await db?.$disconnect(); });

  async function fixture() {
    const sessionToken = randomUUID();
    const {id:userId} = await db.user.create({data:{email:sessionToken+"@example.invalid"}});
    await db.session.create({data:{userId,token:sessionToken,expiresAt:new Date(Date.now()+600_000)}});
    const todos = ["회의","산책","기록","휴식"].map((content,order) => ({
      id:randomUUID(), content, order, done:order===2, createdAt:new Date(), startedAt:order===3 ? new Date() : null,
      deviationSeconds:0, resumeCount:0, targetFocusMinutes:30, resumeNote:"메모",
    }));
    const log = await db.dailyLog.create({data:{userId,dateKey,monthKey:"2098-12",todos,memo:"전체",todoCount:4,doneCount:1}});
    const read = () => db.dailyLog.findUniqueOrThrow({where:{id:log.id}});
    return {owner:{userId,sessionToken},log,read};
  }

  it("미리보기는 날짜에 쓰지 않고 확인은 예약 시각만 바꾸며 이전 버전은 거절한다", async () => {
    const {owner,log,read} = await fixture();
    const service = new PlanningService(db,zone,{model:"mock",limit:1});
    const plan = await service.preview(owner,{today:dateKey,command:"오늘 회의 오후 3시로 옮겨줘"});
    expect(await read()).toEqual(log);
    const request = {dateKey,scheduledStartAt:plan.scheduledStartAt,todoId:plan.items[0].id,expectedRevision:plan.expectedRevision};
    await expect(service.confirmTime(owner,request)).resolves.toBe(true);
    await expect(service.confirmTime(owner,request)).resolves.toBe(true);
    await expect(service.confirmTime(owner,{...request,scheduledStartAt:"2098-12-30T07:00:00.000Z"})).rejects.toThrow("PLAN_CONFLICT");
    await expect(service.confirmTime({...owner,sessionToken:randomUUID()},request)).rejects.toThrow("UNAUTHORIZED");
    const current = await read();
    expect(current.todos[0]).toMatchObject({id:log.todos[0].id,content:"회의",resumeNote:"메모",scheduledStartAt:new Date("2098-12-30T06:00:00Z")});
    expect(current.memo).toBe("전체");
    expect(current.revision).toEqual(1);
  });

  it("모의 AI 예산 제안은 완료·집중 제외, 한도 공유 및 승인 후 이월과 취소를 지원한다", async () => {
    const {owner,log,read} = await fixture();
    const fetcher:typeof fetch = async () => Response.json({status:"completed",output:[{content:[{type:"output_text",text:'{"strategy":"order","topic":"산책"}'}]}]});
    const service = new PlanningService(db,zone,{apiKey:"mock",model:"mock",limit:1,fetcher});
    const query = {command:"산책은 유지하고 나머지 일정 조정",availableMinutes:30,today:dateKey};
    const plan = await service.preview(owner,query);
    expect(await read()).toEqual(log);
    expect(plan.items.map(item => item.content)).toEqual(["회의"]);
    await expect(service.preview(owner,query)).rejects.toThrow("PLAN_LIMIT");
    const carry = new CarryRepository(db,zone);
    const receipt = await carry.carry(owner,{dateKey,expectedRevision:plan.expectedRevision,targetDateKey:plan.targetDateKey,todoIds:[plan.items[0].id],requestId:randomUUID()});
    expect((await read()).todos.length).toBe(3);
    await carry.undo(owner,receipt.id);
    expect((await read()).todos.map(todo => todo.id)).toEqual(log.todos.map(todo => todo.id));
  });
});
