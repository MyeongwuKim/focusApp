import type { AchievementProgressListQuery } from "../graphql/generated";

type AchievementCategory = "focus" | "done" | "streak" | "weekly";
type AchievementScope = "total" | "streak" | "weekly";
type AchievementTier = "bronze" | "silver" | "gold" | "platinum" | "ruby" | "diamond";

export type AchievementProgressRecord = Omit<
  AchievementProgressListQuery["achievementProgressList"][number],
  "category" | "scope" | "tier"
> & {
  category: AchievementCategory;
  scope: AchievementScope;
  tier: AchievementTier;
};
