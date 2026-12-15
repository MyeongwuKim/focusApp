import { ApolloServer } from "@apollo/server";
import { expect, it } from "vitest";
import { typeDefs, resolvers } from "../../graphql/schema.js";

it("세션 없이 현재 실행 정보와 집중 종료를 요청할 수 없다", async () => {
  const server = new ApolloServer({ typeDefs, resolvers });
  try {
    for (const query of [
      "{ activeTimer { dateKey } }",
      "{ activeFlow { sessionId } }",
      'mutation { stopTodoFocus(input:{dateKey:"2026-04-29",todoId:"todo",requestId:"r",expectedRevision:1}){stoppedFocusSeconds} }',
      'mutation { startFlow(input:{dateKey:"2026-04-29",pageId:"p",requestId:"r",expectedRevision:1}){currentTodoId} }',
      'mutation { controlFlow(input:{sessionId:"s",currentTodoId:"t",version:1,action:SKIP,requestId:"r",expectedRevision:1}){skippedCount} }',
    ]) {
      const response = await server.executeOperation({ query });
      expect(response.body).toMatchObject({ singleResult: { errors: [{ extensions: { code: "UNAUTHORIZED" } }] } });
    }
  } finally {
    await server.stop();
  }
});
