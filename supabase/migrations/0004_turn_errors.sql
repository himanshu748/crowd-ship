-- Short, secret-free description of why a model turn failed.
-- Error class name, HTTP status (if any) and the provider's message (max 200 chars).
alter table turns add column if not exists error text;
