# API domain guide

- Routes validate transport shape; controllers coordinate; services own profile, room, account, and deletion rules.
- Keep Firestore reads, reservation checks, and writes in the existing transactions. Read all required documents before the first write.
- Preserve `AppError` codes and HTTP status mapping, route authentication middleware, and OpenAPI contracts.
- Shared Firebase Auth failure classification lives in `src/utils/firebase-auth-errors.ts`.
- Profile HTTP contract tests: `src/controllers/users.http.test.ts`; identity/auth tests: `src/middleware/auth.test.ts`; profile rules: `src/services/users.service.test.ts` and `src/services/email-change.test.ts`.
- Validate with `npm run typecheck`, focused Vitest files, and `npm run build` from this package.
