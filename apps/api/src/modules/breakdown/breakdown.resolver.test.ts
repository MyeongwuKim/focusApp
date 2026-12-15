import { ApolloServer } from "@apollo/server";
import { expect, it } from "vitest";
import { typeDefs, resolvers } from "../../graphql/schema.js";

it("기존 날짜의 하위 항목이 없으면 추천 false와 빈 목록을 돌려준다", async () => {
  const server = new ApolloServer({
    typeDefs, resolvers: { ...resolvers, Query: {
      dailyLog: () => ({ todos: [{ id: "legacy" }] }),
    } },
  });
  try {
    const response = await server.executeOperation({
      query: '{ dailyLog(dateKey:"2026-12-12") { todos { id suggestBreakdown subtasks { id title done completedAt } } } }',
    });
    expect(response.body).toMatchObject({
      singleResult: { data: { dailyLog: { todos: [{ id: "legacy", suggestBreakdown: false, subtasks: [] }] } } },
    });
  } finally {
    await server.stop();
  }
});

it("사용자 세션 없이 세분화·적용·체크를 요청할 수 없다", async () => {
  const server = new ApolloServer({ typeDefs, resolvers });
  try {
    for (const field of [
      "suggestTodoBreakdown(input:$input)",
      "applyTodoBreakdown(input:$input) { revision }",
      "setTodoSubtaskDone(input:$input) { revision }",
    ]) {
      const name = field.split("(")[0];
      const type = name[0].toUpperCase() + name.slice(1) + "Input";
      const input = { dateKey: "2026-12-12", todoId: "legacy", requestId: "r", expectedRevision: 1,
        ...(name.startsWith("apply") ? { titles: ["자료 모으기"] } : {}),
        ...(name.startsWith("set") ? { subtaskId: "child", done: true } : {}),
      };
      const response = await server.executeOperation({ query: 'mutation($input:' + type + '!) { ' + field + ' }', variables: { input } });
      expect(response.body).toMatchObject({ singleResult: { errors: [{ extensions: { code: "UNAUTHORIZED" } }] } });
    }
  } finally {
    await server.stop();
  }
});
