import { createHash } from "node:crypto";
import type { PersonalPlanEdit } from "./personal-plans.ts";
import type { PersonalPlan } from "./trip.ts";

const normalizedValues = ({ id, dayId, stopId, date, title, startsAt, location, notes }: PersonalPlan) =>
  [id, dayId, stopId, date, title, startsAt, location, notes];
const digest = (parts: string[]) => createHash("sha256").update(JSON.stringify(parts), "utf8").digest("hex");

export const creationIntentDigest = (plan: PersonalPlan) => digest(["morrovia.personal-plan.create.v1", ...normalizedValues(plan)]);
export const editIntentDigest = (input: PersonalPlanEdit) =>
  digest(["morrovia.personal-plan.edit.v1", input.operationId, input.expectedRevision, ...normalizedValues(input.plan)]);
