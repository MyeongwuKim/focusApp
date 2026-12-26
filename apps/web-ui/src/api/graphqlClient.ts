import type { TypedDocumentString } from "../graphql/generated";
import { assertCurrentAuthSession, captureAuthSession } from "./authSession";
import { buildAuthHeaders } from "./authHeaders";
import { fetchWithBackendStatus } from "./backendConnectivity";
import { getGraphqlEndpoint } from "./graphqlEndpoint";
import type { GraphQLResponse } from "./graphqlResponse";

type RequestGraphqlOptions = {
  signal?: AbortSignal;
};

type RequestVariables<TVariables> = Record<string, never> extends TVariables
  ? [] | [TVariables] | [TVariables | undefined, RequestGraphqlOptions]
  : [TVariables] | [TVariables, RequestGraphqlOptions];

export async function requestGraphql<TResult, TVariables>(
  document: TypedDocumentString<TResult, TVariables>,
  ...variablesInput: RequestVariables<TVariables>
) {
  const data = await executeGraphql(document, variablesInput, {
    returnNullOnUnauthorized: false,
  });

  if (!data) {
    throw new Error("GraphQL response data is empty");
  }

  return data;
}

export async function requestGraphqlOrNull<TResult, TVariables>(
  document: TypedDocumentString<TResult, TVariables>,
  ...variablesInput: RequestVariables<TVariables>
) {
  return executeGraphql(document, variablesInput, {
    returnNullOnUnauthorized: true,
  });
}

async function executeGraphql<TResult, TVariables>(
  document: TypedDocumentString<TResult, TVariables>,
  variablesInput: RequestVariables<TVariables>,
  options: { returnNullOnUnauthorized: boolean }
) {
  const session = captureAuthSession();
  const variables = variablesInput[0];
  const requestOptions = variablesInput[1];
  const response = await fetchWithBackendStatus(getGraphqlEndpoint(), {
    method: "POST",
    headers: buildAuthHeaders(),
    signal: requestOptions?.signal,
    body: JSON.stringify({
      query: document.toString(),
      ...(variables === undefined ? {} : { variables }),
    }),
  });

  assertCurrentAuthSession(session);
  if (response.status === 401 && options.returnNullOnUnauthorized) {
    return null;
  }

  if (!response.ok) {
    throw new Error(`GraphQL request failed: ${response.status}`);
  }

  const result = (await response.json()) as GraphQLResponse<TResult>;
  assertCurrentAuthSession(session);
  if (result.errors?.length) {
    const first = result.errors[0];
    const error = new Error(first?.message ?? "GraphQL request failed");
    // 문구가 바뀌어도 저장 충돌과 네트워크 실패를 구분할 수 있도록 코드만 전달한다.
    const code = first?.extensions?.code;
    if (typeof code === "string") Object.assign(error, { graphQLCode: code });
    throw error;
  }

  if (!result.data) {
    throw new Error("GraphQL response data is empty");
  }

  return result.data;
}
