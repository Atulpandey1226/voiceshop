-- How much of the shared AI key's daily allowance is used. One row per day for the whole server: no shop data in it.
create table ai_usage (
  day            date primary key,
  tokens         bigint not null default 0 check (tokens >= 0),
  requests       integer not null default 0 check (requests >= 0),
  requests_left  integer,   -- as last reported by the provider
  requests_limit integer
);
grant select, insert, update on ai_usage to vs_app;
