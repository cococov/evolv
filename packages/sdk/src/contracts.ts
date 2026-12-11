import { Type as T, type Static } from "@sinclair/typebox";
const obj = { additionalProperties: false };
export const key = T.String({ pattern: "^[a-z][a-z0-9-]{1,47}$" });
export const uuid = T.String({ format: "uuid" });
const nonblank = (maxLength: number) =>
  T.String({ minLength: 1, maxLength, pattern: "\\S" });
export const params = T.Object({ project: key }, obj);
export const item = T.Object({ project: key, id: uuid }, obj);
export const requestCategory = T.String({ pattern: "^[a-z][a-z0-9-]{0,31}$" });
export const submission = T.Object(
  {
    title: nonblank(120),
    description: nonblank(3000),
    clientId: uuid,
    category: T.Optional(requestCategory),
  },
  obj,
);
export const exchange = T.Object({ subject: nonblank(160) }, obj);
export const decision = T.Object(
  { moderation: T.Union([T.Literal("approved"), T.Literal("rejected")]) },
  obj,
);
export const page = T.Object(
  {
    limit: T.Optional(T.Integer({ minimum: 1, maximum: 100 })),
    offset: T.Optional(T.Integer({ minimum: 0, maximum: 100000 })),
  },
  obj,
);
export const record = T.Object({
  id: uuid,
  project: key,
  title: T.String(),
  description: T.String(),
  moderation: T.Union([
    T.Literal("pending"),
    T.Literal("approved"),
    T.Literal("rejected"),
  ]),
  development: T.String(),
  onRoadmap: T.Boolean(),
  tags: T.Array(T.String()),
  duplicateOf: T.Union([uuid, T.Null()]),
  votes: T.Integer(),
  voted: T.Boolean(),
  created: T.String(),
  category: T.Optional(T.Union([requestCategory, T.Null()])),
  staffComments: T.Optional(T.Array(T.Object({ id: uuid, body: T.String() }))),
});
export const session = T.Object({
  accessToken: T.String(),
  expiresIn: T.Integer(),
});
export type Suggestion = Static<typeof record>;
export type Submission = Static<typeof submission>;
export type Session = Static<typeof session>;
export const tagName = nonblank(32);
export const tags = T.Array(tagName, { maxItems: 12, uniqueItems: true });
export const category = T.Union([
  T.Literal("problem"),
  T.Literal("idea"),
  T.Literal("comment"),
]);
export const horizon = T.Union([
  T.Literal("now"),
  T.Literal("next"),
  T.Literal("later"),
]);
export const feedbackSubmission = T.Object(
  { ...submission.properties, category },
  obj,
);
export const commentSubmission = T.Object(
  { body: nonblank(1500), clientId: uuid },
  obj,
);
export const commentRecord = T.Object({
  id: uuid,
  body: T.String(),
  moderation: record.properties.moderation,
  created: T.String(),
});
export const publicRoadmap = T.Object({
  id: uuid,
  title: T.String(),
  description: T.String(),
  horizon,
});
export const sharedBoard = T.Array(
  T.Object({
    id: uuid,
    title: T.String(),
    cards: T.Array(T.Object({ title: T.String() })),
  }),
);
export const requestDevelopment = T.Union([
  T.Literal("backlog"),
  T.Literal("planned"),
  T.Literal("in_progress"),
  T.Literal("in_review"),
  T.Literal("done"),
]);
export const config = T.Object({
  requestKanban: T.Optional(T.Boolean()),
  requestBoardV2: T.Optional(T.Boolean()),
  requestFeatures: T.Optional(T.Boolean()),
  requests: T.Boolean(),
  voting: T.Boolean(),
  publicRead: T.Boolean(),
  feedback: T.Boolean(),
  comments: T.Boolean(),
  kanban: T.Boolean(),
  roadmap: T.Boolean(),
  boardShared: T.Boolean(),
  anonymousFeedback: T.Boolean(),
  submissions: T.Boolean(),
  locale: T.Union([T.Literal("en"), T.Literal("es")]),
  accent: T.String(),
});
export const searchPage = T.Object(
  {
    ...page.properties,
    q: T.Optional(T.String({ maxLength: 120 })),
    tag: T.Optional(T.String({ maxLength: 32 })),
    moderation: T.Optional(record.properties.moderation),
    category: T.Optional(requestCategory),
    development: T.Optional(requestDevelopment),
    sort: T.Optional(T.Union([T.Literal("recent"), T.Literal("votes")])),
    mine: T.Optional(T.Boolean()),
    includeRejected: T.Optional(T.Boolean()),
  },
  obj,
);
export const kanbanQuery = T.Object(
  {
    ...page.properties,
    development: requestDevelopment,
    q: searchPage.properties.q,
    category: searchPage.properties.category,
    sort: searchPage.properties.sort,
  },
  obj,
);
export const kanbanItem = T.Union([
  T.Object({ kind: T.Literal("request"), request: record }, obj),
  T.Object({ kind: T.Literal("card"), title: T.String() }, obj),
]);
export type KanbanQuery = Static<typeof kanbanQuery>;
export type KanbanItem = Static<typeof kanbanItem>;
export type FeedbackSubmission = Static<typeof feedbackSubmission>;
export type RoadmapEntry = Static<typeof publicRoadmap>;
export type Comment = Static<typeof commentRecord>;
export type SharedBoard = Static<typeof sharedBoard>;
export type Config = Static<typeof config>;
