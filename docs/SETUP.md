# Running Bedrock

## Desktop or browser

Follow the [quick start](../README.md#run-from-source). The first launch downloads Electron if needed. If its download was skipped, run `node node_modules/electron/install.js`. Quit the app fully before changing startup variables or running another instance.

For browser-only use, run `npm start` and open http://127.0.0.1:19765. This starts the same local Node service and a separate lesson viewer on port 19767. Stop with Ctrl+C. The desktop app provides secure provider storage, OAuth, native folder selection and backup dialogs. Use environment variables for browser mode. Keep both local ports private. These services assume a trusted machine and have no network-user authentication.

The standalone default is `~/Documents/Bedrock Study Workspace`. Override with `BEDROCK_ROOT` pointing to an existing folder. Set `BEDROCK_PORT` to change the main port. The lesson port defaults to the main port plus two. The data directory defaults to `~/Library/Application Support/Bedrock Study` on macOS, `%APPDATA%\Bedrock Study` on Windows or `~/.local/share/Bedrock Study` on Linux. Override with `BEDROCK_DATA` outside the workspace. Use a separate data directory for each independent profile. Changing the study folder alone can retain previous local records.

## AI connections

![Desktop AI connection dialog](providers.png)

Choose **Set up AI** in Chat. Saving restarts the local service, so finish active jobs first. Choose **Local workspace only** to remove saved credentials. Before saving, use **Check Codex login** to check local sign-in or **Test connection** to send a single “Reply with OK.” prompt to the selected API. The API test uses the entered credentials and model, may incur a charge and runs independently of workspace sharing. It sends no files or chat history and does not save the connection. A successful test confirms a text reply, not structured lesson support.

- **Codex CLI** — Install with `npm install -g @openai/codex`, run `codex login` and check `codex login status`. Start Bedrock from the same terminal. The model is optional. Set `BEDROCK_CODEX_BIN` to the native executable if it is outside PATH or Windows only finds a command wrapper. Use a recent CLI supporting `exec --ephemeral --ignore-user-config`. Bedrock passes text through stdin in a temporary directory with read-only sandboxing, shell tools and web search disabled. The CLI uses its own login and sends prompts to its service.
- **DeepSeek** — Enter your own key and a model such as `deepseek-flash`. The client uses [DeepSeek Chat Completions](https://api-docs.deepseek.com/).
- **OpenAI** — Enter an API key and a Chat Completions model ID available to your account. Codex login is separate.
- **Compatible endpoint** — For a local example, install [Ollama](https://ollama.com/download), start the app or run `ollama serve`, then run `ollama pull qwen3:8b`. Use `http://127.0.0.1:11434/v1` and `qwen3:8b`. Leave the key empty on loopback. For a hosted service enter its HTTPS API base and key. Bedrock appends `/chat/completions` and expects a non-streaming text response in `choices[0].message.content`. Responses-only and Anthropic-native APIs need a compatible adapter.
- **Dify** — Publish a Chatflow that passes the user query to a model and returns the answer unchanged. Use its app key and API base, for example `https://api.dify.ai/v1`. Preserve JSON output for lessons and workspace proposals. A shared gateway is optional.

### Environment configuration

Set variables in the shell before starting Bedrock. There is no automatic .env loader. Startup settings take precedence over the desktop picker. Example for macOS or Linux

```sh
BEDROCK_AI_PROVIDER=compatible BEDROCK_AI_URL=http://127.0.0.1:11434/v1 BEDROCK_AI_MODEL=qwen3:8b npm start
```

PowerShell equivalent

```powershell
$env:BEDROCK_AI_PROVIDER = "compatible"
$env:BEDROCK_AI_URL = "http://127.0.0.1:11434/v1"
$env:BEDROCK_AI_MODEL = "qwen3:8b"
npm start
```

Other provider values are `off`, `codex`, `deepseek`, `openai` and `dify`. Use `BEDROCK_AI_KEY` for Chat Completions, or `BEDROCK_DIFY_KEY` and `BEDROCK_DIFY_URL` for Dify. Supply secrets privately through your environment. Never include keys in source, screenshots or release-config.json.

## Documents and tests

Basic Markdown and PDF reading works without Python. For Office creation, spreadsheets and the full tests, install Python 3.12. On macOS run

```sh
python3.12 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements-dev-lock.txt
npm run check
npm test
```

On Windows use `py -3.12 -m venv .venv` and `.venv\Scripts\Activate.ps1` in PowerShell before the same pip and npm commands. Run tests with provider environment variables unset. Use requirements-lock.txt instead for runtime only.

For Office rendering install LibreOffice and Poppler. For local transcription install FFmpeg and whisper.cpp and point `BEDROCK_WHISPER_MODEL` at a compatible ggml model file. Put executables on PATH or set `BEDROCK_SOFFICE`, `BEDROCK_PDFTOPPM`, `BEDROCK_FFMPEG` and `BEDROCK_WHISPER` to their full paths. These tools and model weights are separate downloads.

## School and email connections

In Workspace settings enter your school's Canvas HTTPS origin without a course path. Sign in, choose courses and destinations, then save and sync. Automatic sync needs the app running and the device online. School login policies may prevent embedded sign-in. Optional HKUST math sync requires a valid course key in `BEDROCK_WEBWORK_COURSE`.

For Outlook register a desktop OAuth app with a localhost redirect and set `BEDROCK_OUTLOOK_CLIENT_ID`. For Google enable Gmail and Calendar APIs, create a Desktop OAuth client, configure test users and set `BEDROCK_GOOGLE_CLIENT_ID` on both desktop and gateway. Google token exchange requires a signed-in [gateway](../gateway/DEPLOYMENT.md). Microsoft exchange uses Microsoft directly. Check your institution's consent requirements. Leave these features disconnected if you only need local files.

## Where data goes

1. Electron talks to the local Node service over loopback. Files stay in your chosen folder. The local SQLite database contains the index, calendar, history and jobs. Backups include private files, records and Trash. Keep them private.
2. The desktop provider file uses Electron secure storage. The local service receives credentials in memory through its process environment. Canvas sessions and credentials also live in the local profile. Protect the whole profile. Provider credentials are excluded from portable backups.
3. After AI consent, prompts, recent context, selected attachment paths and extracted text (up to 40,000 characters per chat attachment) go to the selected provider. Search, reads and file changes require approval. Direct chat keeps recent context in memory. Local history can outlast the session.
4. Teaching and planning send relevant source text. Recording summaries send transcripts. Enabled email extraction sends email content. Take care with private material and obtain permission before recording. A local endpoint may itself forward requests.
5. With a gateway, requests pass through its operator to Dify and its model service. Google authorization codes and refresh requests also pass through that gateway. External retention, costs and deletion depend on those services. Revoking sharing prevents future AI requests and cannot recall previously sent content.
