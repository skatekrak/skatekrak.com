-- Email verification now gates resource creation: grandfather in every account created before it existed
UPDATE "users" SET "emailVerified" = true WHERE "emailVerified" = false;
