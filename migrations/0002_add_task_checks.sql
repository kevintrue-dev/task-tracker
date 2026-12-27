ALTER TABLE tasks
  ADD CONSTRAINT tasks_status_check
    CHECK (status IN ('todo', 'in-progress', 'done')),
  ADD CONSTRAINT tasks_priority_check
    CHECK (priority IN ('low', 'medium', 'high'));