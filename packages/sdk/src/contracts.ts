import { Type as T, type Static } from "@sinclair/typebox";
const obj = { additionalProperties: false };
export const key = T.String({ pattern: "^[a-z][a-z0-9-]{1,47}$" });
export const uuid = T.String({ format: "uuid" });
const nonblank = (maxLength: number) =>
  T.String({ minLength: 1, maxLength, pattern: "\\S" });
export const params = T.Object({ project: key }, obj);
export const item = T.Object({ project: key, id: uuid }, obj);
export const submission = T.Object(
  { title: nonblank(120), description: nonblank(3000), clientId: uuid },
  obj,
);
export const exchange = T.Object({ subject: nonblank(160) }, obj);
export const login = T.Object(
  { login: nonblank(80), password: nonblank(256) },
  obj,
);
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
  votes: T.Integer(),
  voted: T.Boolean(),
  created: T.String(),
});
export const session = T.Object({
  accessToken: T.String(),
  expiresIn: T.Integer(),
});
export type Suggestion = Static<typeof record>;
export type Submission = Static<typeof submission>;
export type Session = Static<typeof session>;
