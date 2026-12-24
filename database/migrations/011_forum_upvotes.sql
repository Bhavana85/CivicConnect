-- Migration: 011_forum_upvotes.sql
-- Description: One upvote per user per forum post.
--
-- Until now POST /api/forum/:id/upvote ran `upvotes = upvotes + 1` with no record
-- of who voted, so one account could raise a post's count without limit. This
-- table records each vote; the primary key makes a second vote by the same user
-- impossible at the database level.
--
-- Additive only:
--   * No existing table or column is changed.
--   * forum_posts.upvotes stays as the displayed counter. Counts that already
--     exist cannot be attributed to users, so they are kept as they are and only
--     new, recorded votes add to them.
--   * Deleting a post or a user removes their vote rows (ON DELETE CASCADE).
--
-- Rollback (manual, destructive to the vote records only):
--   DROP TABLE forum_post_upvotes;

BEGIN;

CREATE TABLE IF NOT EXISTS forum_post_upvotes (
    post_id     UUID        NOT NULL REFERENCES forum_posts(id) ON DELETE CASCADE,
    user_id     UUID        NOT NULL REFERENCES users(id)       ON DELETE CASCADE,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (post_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_forum_post_upvotes_user ON forum_post_upvotes (user_id);

COMMIT;
