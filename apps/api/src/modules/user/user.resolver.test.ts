import { buildASTSchema, concatAST } from "graphql";
import { expect, it } from "vitest";
import { typeDefs } from "../../graphql/schema.js";

it("사용자 조회는 유지하고 계정 생성은 OAuth 인증 경로에만 둔다", () => {
  const schema = buildASTSchema(concatAST(typeDefs));
  expect(schema.getQueryType()?.getFields()).toHaveProperty("me");
  expect(schema.getMutationType()?.getFields()).not.toHaveProperty("createUser");
  expect(schema.getType("CreateUserInput")).toBeUndefined();
});
