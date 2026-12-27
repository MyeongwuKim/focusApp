import { planningResolvers, planningTypeDefs } from "../modules/planning/planning.resolver.js";
import { recurringResolvers, recurringTypeDefs } from "../modules/routine-template/recurring.resolver.js";
import { executionResolvers } from "../modules/execution/execution.resolver.js";
import { executionTypeDefs } from "../modules/execution/execution.schema.js";
import { breakdownResolvers, breakdownTypeDefs } from "../modules/breakdown/breakdown.resolver.js";
import { carryResolvers } from "../modules/carry/carry.resolver.js";
import { recapResolvers } from "../modules/recap/recap.resolver.js";
import { activityResolvers, activityTypeDefs } from "../modules/activity/activity.resolver.js";
import { gql } from "graphql-tag";
import { dailyLogResolvers, dailyLogTypeDefs } from "../modules/daily-log/daily-log.resolver.js";
import { userResolvers, userTypeDefs } from "../modules/user/user.resolver.js";
import {
  taskCollectionResolvers,
  taskCollectionTypeDefs
} from "../modules/task-collection/task-collection.resolver.js";
import {
  routineTemplateResolvers,
  routineTemplateTypeDefs,
} from "../modules/routine-template/routine-template.resolver.js";
import {
  notificationSettingsResolvers,
  notificationSettingsTypeDefs,
} from "../modules/notification-settings/notification-settings.resolver.js";
import {
  pushDeviceTokenResolvers,
  pushDeviceTokenTypeDefs,
} from "../modules/push-device-token/push-device-token.resolver.js";
import {
  achievementResolvers,
  achievementTypeDefs,
} from "../modules/achievement/achievement.resolver.js";
import { thoughtResolvers, thoughtTypeDefs } from "../modules/thought/thought.resolver.js";

type ResolverRecord = Record<string, Record<string, unknown>>;

function mergeResolvers(...resolverGroups: ResolverRecord[]): ResolverRecord {
  return resolverGroups.reduce<ResolverRecord>((acc, current) => {
    for (const key of Object.keys(current)) {
      acc[key] = {
        ...(acc[key] ?? {}),
        ...current[key],
      };
    }
    return acc;
  }, {});
}

export const typeDefs = [
  gql`
    schema {
      query: Query
      mutation: Mutation
    }

    type Query {
      _empty: String
    }
  `,

  dailyLogTypeDefs,
  recurringTypeDefs,
  planningTypeDefs,
  executionTypeDefs,
  breakdownTypeDefs,
  userTypeDefs,
  taskCollectionTypeDefs,
  routineTemplateTypeDefs,
  notificationSettingsTypeDefs,
  pushDeviceTokenTypeDefs,
  achievementTypeDefs,
  thoughtTypeDefs,
  activityTypeDefs,
];

export const resolvers = mergeResolvers(
  dailyLogResolvers,
  recurringResolvers,
  planningResolvers,
  executionResolvers,
  breakdownResolvers,
  userResolvers,
  taskCollectionResolvers,
  routineTemplateResolvers,
  notificationSettingsResolvers,
  pushDeviceTokenResolvers,
  achievementResolvers,
  thoughtResolvers,
  activityResolvers,
  recapResolvers,
  carryResolvers,
);
