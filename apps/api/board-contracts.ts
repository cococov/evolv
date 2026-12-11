import { Type as T, type Static } from "@sinclair/typebox";
import { uuid, tags } from "../../packages/sdk/src/contracts.ts";
import { tagCatalog } from "./tags.ts";
const strict = { additionalProperties: false };
const title = (maxLength: number) =>
  T.String({ minLength: 1, maxLength, pattern: "\\S" });
const nullableId = T.Union([uuid, T.Null()]);
const priority = T.Union([
  T.Literal("low"),
  T.Literal("medium"),
  T.Literal("high"),
]);
const color = T.Union([
  T.Literal("slate"),
  T.Literal("amber"),
  T.Literal("violet"),
  T.Literal("green"),
  T.Literal("blue"),
  T.Literal("rose"),
]);
export const requirementKind = T.Union([
  T.Literal("development"),
  T.Literal("deployment"),
]);
const requirement = T.Object({ id: uuid, kind: requirementKind }, strict);
export type Requirement = Static<typeof requirement>;
const cardFields = {
  requirements: T.Optional(T.Array(requirement)),
  tags: T.Optional(tags),
  publicTitle: T.Optional(T.String({ maxLength: 120 })),
  columnId: uuid,
  title: title(120),
  description: T.String({ maxLength: 3000 }),
  priority,
  assignee: nullableId,
};
export const workflowStage = T.Union([
  T.Literal("ideas"),
  T.Literal("backlog"),
  T.Literal("refinement"),
  T.Literal("in_progress"),
  T.Literal("in_review"),
  T.Literal("done"),
  T.Literal("discarded"),
  T.Null(),
]);
export const workflowText = title(8000);
export const moveError = T.Object({
  message: T.String(),
  requestId: T.String(),
  workflowWarning: T.Optional(
    T.Union([T.Literal("without_plan"), T.Literal("without_review")]),
  ),
});
const plan = T.Optional(T.String({ maxLength: workflowText.maxLength }));
export type WorkflowStage = Static<typeof workflowStage>;
const columnFields = {
  title: title(40),
  color,
  stage: T.Optional(workflowStage),
};
const version = T.Integer({ minimum: 0 });
export const change = T.Union([
  T.Object(
    {
      type: T.Literal("card.create"),
      version,
      ...cardFields,
      assignee: T.Optional(nullableId),
      plan,
      requestId: T.Optional(uuid),
    },
    strict,
  ),
  T.Object(
    {
      type: T.Literal("card.update"),
      confirmWorkflow: T.Optional(T.Boolean()),
      version,
      id: uuid,
      ...cardFields,
      plan,
      beforeId: nullableId,
    },
    strict,
  ),
  T.Object(
    {
      type: T.Literal("card.move"),
      confirmWorkflow: T.Optional(T.Boolean()),
      version,
      id: uuid,
      columnId: uuid,
      beforeId: nullableId,
    },
    strict,
  ),
  T.Object({ type: T.Literal("card.delete"), version, id: uuid }, strict),
  T.Object(
    {
      type: T.Union([
        T.Literal("card.plan"),
        T.Literal("card.result"),
        T.Literal("card.close"),
      ]),
      version,
      id: uuid,
      text: workflowText,
    },
    strict,
  ),
  T.Object(
    { type: T.Literal("column.create"), version, ...columnFields },
    strict,
  ),
  T.Object(
    { type: T.Literal("column.update"), version, id: uuid, ...columnFields },
    strict,
  ),
  T.Object(
    {
      type: T.Literal("column.move"),
      version,
      id: uuid,
      direction: T.Union([T.Literal("left"), T.Literal("right")]),
    },
    strict,
  ),
  T.Object({ type: T.Literal("column.delete"), version, id: uuid }, strict),
]);
export const boardQuery = T.Object({ requestId: T.Optional(uuid) }, strict);
export const board = T.Object({
  version,
  columnLimit: T.Integer({ minimum: 1 }),
  codexRepository: T.Optional(T.String()),
  columns: T.Array(T.Object({ id: uuid, ...columnFields })),
  cards: T.Array(
    T.Object({
      id: uuid,
      number: T.Integer(),
      ...cardFields,
      requirements: T.Array(
        T.Object({ id: uuid, kind: requirementKind, pending: T.Boolean() }),
      ),
      deployedRevision: T.Union([T.String(), T.Null()]),
      requestId: nullableId,
      plan: T.String(),
      result: T.String(),
      planApproved: T.Boolean(),
    }),
  ),
  currentMemberId: nullableId,
  members: T.Array(T.Object({ id: uuid, name: T.String() })),
  tags: tagCatalog,
});
export type Board = Static<typeof board>;
export type Change = Static<typeof change>;
export type Card = Board["cards"][number];
export type Column = Board["columns"][number];
