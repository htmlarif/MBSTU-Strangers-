# MBSTU Strangers — v1.0

Independent campus-inspired anonymous text-chat prototype. Not affiliated with or endorsed by Mawlana Bhashani Science and Technology University (MBSTU). No university identity verification is implemented. The service is limited to adults aged 18+ by self-attestation.

## Run locally
1. Install Node.js 20 or newer from https://nodejs.org/ (use a supported LTS release).
2. Open a terminal in this project folder (the folder containing `package.json`).
3. Run `npm start`. No third-party packages or database are required.
4. Visit http://localhost:3000. For a two-user test, open a normal browser window and a separate private/incognito window or a different browser. Two ordinary tabs share the same session cookie. Accept the age and community rules in both windows and start chatting.
5. `npm test` runs the automated integration test with three independent sessions.

## Free demo deployment on Render
1. Create a private or public GitHub repository. Upload all files in this folder (not the enclosing ZIP or directory), including `.gitignore`, `public/`, `test/`, and `package.json`.
2. Open https://dashboard.render.com/ and choose New > Web Service. Connect the repository.
3. Set name to `mbstu-strangers` (or another available name), runtime Node, instance type Free, build command `npm install`, start command `npm start`, and health check path `/health`.
4. Add environment variables: `NODE_ENV=production` and `ADMIN_TOKEN` set to a secret random value of at least 24 characters. Use `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` to generate a secret locally. Never commit it to GitHub. Optionally set `PUBLIC_ORIGIN` to your exact deployed HTTPS origin without a trailing slash, e.g. `https://YOUR-APP.onrender.com`. Leave `TRUST_PROXY` unset unless you have verified the platform's trusted proxy behavior.
5. Deploy. Open the HTTPS URL that Render assigns. Share only that actual URL. Test with two independent browsers/devices. Do not host this as a static-only site on Netlify or GitHub Pages; the Node server must run continuously while chatting.
6. Open `/admin` on your deployed URL and enter the admin token to view reports and suspend a reported browser session for 24 hours.

You can also use the included `render.yaml` as a Blueprint. It specifies a free, single-instance service and a generated admin secret. Check Render's dashboard for the actual secret and URL. See https://render.com/docs/free and https://render.com/docs/web-services. Free services can sleep after inactivity, and the free local filesystem is ephemeral: report files may disappear on restart/redeploy. This tier is for testing, not dependable public moderation.

## Technology and structure
- `server.js`: native Node HTTP server, server-sent events (SSE) for real-time server-to-client events, JSON POST endpoints, room membership, matching, moderation, security headers, rate limits.
- `public/`: responsive HTML/CSS/JS website, icon and admin dashboard.
- `test/chat.test.js`: automated test of access rules, independent sessions, matching, message isolation, typing, skip, block, reporting, admin authentication and ban.
- `render.yaml`: optional hosting configuration.

## Moderation and privacy
The server has no registration or named profile. A random session cookie authenticates requests. Text is rendered as text, not executable HTML. Up to 30 messages per room are temporarily held in memory, and ended-room evidence is available for up to 10 minutes. Submitted reports contain a hashed session ID and up to 20 recent messages, stored in `data/reports.jsonl` (or `REPORT_FILE`). No automatic content classifier, strong identity checks or verified age checks are provided. The reports dashboard requires an environment-configured secret; the secret stays in browser memory during admin use. Blocking and banning are browser-session based, not permanent, and can be evaded. In-memory bans, rooms and queue reset on restart. HTTPS protects transport when deployed, not end-to-end encryption. No video/voice or attachments. There is no guarantee of anonymity from the hosting operator.

## Before making this publicly available
Use persistent access-controlled report storage, implement retention/deletion and a privacy contact, assign trained moderators and escalation workflows, add stronger age assurance and abuse detection, independently review security and privacy, and perform browser, device, load and hosting tests. Use an appropriate privacy/legal policy. The current prototype is single-process and is not suitable for horizontally scaled replicas without shared state and a cross-instance event system. Public use should remain disabled until these checks are completed.
