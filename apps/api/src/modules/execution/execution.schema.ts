import { gql } from "graphql-tag";

export const executionTypeDefs = gql`
  type ActiveTimer {
    dateKey: String!
    todoId: String
    title: String
    paused: Boolean!
    rest: Boolean!
  }

  type FlowSession {
    sessionId: String!
    dateKey: String!
    pageId: String!
    currentTodoId: String!
    currentTitle: String!
    nextTodoId: String
    nextTitle: String
    version: Int!
    revision: Int!
    doneCount: Int!
    todoCount: Int!
    skippedCount: Int!
    paused: Boolean!
  }

  enum FlowAction { COMPLETE SKIP STOP RESUME }

  input StartFlowInput {
    dateKey: String!
    pageId: String!
    requestId: String!
    expectedRevision: Int!
  }

  input ControlFlowInput {
    sessionId: String!
    version: Int!
    currentTodoId: String!
    expectedRevision: Int!
    requestId: String!
    action: FlowAction!
  }

  input StopTodoFocusInput {
    dateKey: String!
    todoId: String!
    expectedRevision: Int!
    requestId: String!
  }

  type FlowResult {
    flow: FlowSession
    dailyLog: DailyLog!
    skippedCount: Int!
  }

  extend type Query {
    activeTimer: ActiveTimer
    activeFlow: FlowSession
  }
  extend type Mutation {
    startFlow(input: StartFlowInput!): FlowSession!
    controlFlow(input: ControlFlowInput!): FlowResult!
    stopTodoFocus(input: StopTodoFocusInput!): DailyLog!
  }
`;
