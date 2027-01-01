ALTER TABLE tasks ADD COLUMN user_id UUID;

UPDATE tasks SET user_id = (SELECT id FROM users);

ALTER TABLE tasks ALTER COLUMN user_id SET NOT NULL;

ALTER TABLE tasks
  ADD CONSTRAINT tasks_user_id_fkey
    FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE;

CREATE INDEX tasks_user_id_created_at_idx ON tasks (user_id, created_at DESC);