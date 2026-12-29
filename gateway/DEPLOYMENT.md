# Optional shared Dify gateway

Skip this server for local files, Codex, Chat Completions or direct Dify. The gateway is for an operator who wants to keep a Dify key on one server and issue separate Bedrock logins. It is a single-instance service for a trusted group. It has no email verification or password recovery.

## Start with Node

Use Node 24 and a separate terminal in the repository root. Configure secrets through your server environment. Generate independent random values for each secret, for example with `openssl rand -hex 32`.

- `BEDROCK_GATEWAY_JWT_SECRET` must be at least 32 bytes. Keep it stable.
- `BEDROCK_GATEWAY_BOOTSTRAP_TOKEN` is a separate first-admin secret.
- `BEDROCK_DIFY_KEY` is the published Chatflow API key. Set `BEDROCK_DIFY_APP_ID` to a stable identifier for that app. The default `BEDROCK_DIFY_URL` is https://api.dify.ai/v1.
- `BEDROCK_GATEWAY_DATA` is a persistent, private directory outside the checkout. Default is gateway/data.
- For Google OAuth set `BEDROCK_GOOGLE_CLIENT_ID` and, when required, `BEDROCK_GOOGLE_CLIENT_SECRET` on the server.

Run `npm run gateway:start`. Check `curl http://127.0.0.1:3000/health`. The service binds to loopback unless you change `BEDROCK_GATEWAY_HOST`. Set `PORT` to change the port.

## Docker alternative

Put the same settings in a private file outside the checkout with owner-only permissions. Use /data as the container data directory. Run from the repository root.

```sh
docker build -f gateway/Dockerfile -t bedrock-gateway .
docker run -d --name bedrock-gateway --restart unless-stopped \
  --env-file "$HOME/.bedrock-gateway.env" \
  -v bedrock-data:/data -p 127.0.0.1:3000:3000 bedrock-gateway
```

## Connect desktops

On the server, create the first administrator before allowing registration. In a private directory create two owner-readable files. Put a single header line `x-bootstrap-token: YOUR_TOKEN` in bootstrap.header and a JSON object with `email` and `password` fields in admin.json. Use a unique 12–128 character password.

```sh
curl --fail -o /dev/null -H @bootstrap.header -H 'Content-Type: application/json' \
  --data-binary @admin.json http://127.0.0.1:3000/v1/auth/bootstrap
```

Remove the temporary files and unset the bootstrap token after success. Restart the service. Keep signups disabled by default. To enroll users, restrict access to your trusted network before temporarily setting `BEDROCK_GATEWAY_REGISTRATION=1` and restarting. Anyone who can reach registration during that window can create an account.

Provide an HTTPS reverse proxy with a trusted certificate, streaming enabled and upstream http://127.0.0.1:3000. For example, a Caddyfile can contain `study.example.org {\n reverse_proxy 127.0.0.1:3000\n}` with actual line breaks and your own DNS name. Keep the raw port private. On each desktop set only `BEDROCK_GATEWAY_URL=https://study.example.org` plus any public OAuth client IDs. Unset direct AI variables, run `npm run desktop`, sign in and review AI consent.

The gateway stores accounts, sessions, usage and workspace/conversation mappings in SQLite. It forwards prompts to Dify and relays replies. Back up the data directory with the service stopped. Default limits are 100 requests and 1,000,000 input characters per account per month and 10 requests per minute. Set provider spending caps separately. Account deletion attempts Dify conversation cleanup but cannot erase provider logs, backups or local files.
