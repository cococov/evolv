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
const cardFields = {
  tags: T.Optional(tags),
  publicTitle: T.Optional(T.String({ maxLength: 120 })),
  columnId: uuid,
  title: title(120),
  description: T.String({ maxLength: 3000 }),
  priority,
  assignee: nullableId,
};
const columnFields = { title: title(40), color };
const version = T.Integer({ minimum: 0 });
export const change = T.Union([
  T.Object(
    {
      type: T.Literal("card.create"),
      version,
      ...cardFields,
      requestId: T.Optional(uuid),
    },
    strict,
  ),
  T.Object(
    {
      type: T.Literal("card.update"),
      version,
      id: uuid,
      ...cardFields,
      beforeId: nullableId,
    },
    strict,
  ),
  T.Object(
    {
      type: T.Literal("card.move"),
      version,
      id: uuid,
      columnId: uuid,
      beforeId: nullableId,
    },
    strict,
  ),
  T.Object({ type: T.Literal("card.delete"), version, id: uuid }, strict),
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
export const board = T.Object({
  version,
  codexRepository: T.Optional(T.String()),
  columns: T.Array(T.Object({ id: uuid, ...columnFields })),
  cards: T.Array(
    T.Object({
      id: uuid,
      number: T.Integer(),
      ...cardFields,
      requestId: nullableId,
    }),
  ),
  members: T.Array(T.Object({ id: uuid, name: T.String() })),
  tags: tagCatalog,
});
export type Board = Static<typeof board>;
export type Change = Static<typeof change>;
export type Card = Board["cards"][number];
export type Column = Board["columns"][number];
