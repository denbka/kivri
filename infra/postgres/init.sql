-- Give the API ownership of one database. Keep the bootstrap administrator local.
\getenv app_password POSTGRES_PASSWORD
CREATE ROLE codepush LOGIN PASSWORD :'app_password' NOSUPERUSER NOCREATEDB NOCREATEROLE;
ALTER DATABASE codepush OWNER TO codepush;
ALTER ROLE postgres PASSWORD NULL;
