# Bedrock

A desktop workspace for course files, reading notes and planning your semester. Open an ordinary folder, search your material, add recurring classes and keep your notes beside your calendar. No account is required.

![Bedrock displaying a local Markdown note with the study assistant alongside it](docs/workspace.png)

## Run from source

Install Git and Node.js 24 with npm. From a terminal on macOS or Windows, run

```sh
git clone https://github.com/verywaterrrr/bedrock.git
cd bedrock
npm ci
npm run desktop
```

Pick a study folder and confirm your time zone. Try a new folder and a Markdown note first. Electron starts the local service for you. This is a source release. The desktop flow has been tested on Apple Silicon macOS. Windows is an unverified build target.

## Bring your own AI

Open **Chat → Set up AI**. Choose Codex CLI, DeepSeek, OpenAI, an OpenAI-compatible endpoint or a Dify Chatflow. Save the connection and review **Workspace settings → AI data sharing**. You can leave sharing off and use the local workspace.

Attach a document to ask questions, generate lessons from text in slides and PDFs, or draft a revision plan. Model quality and structured output support vary. Check citations and dates against the original material.

- [Installation, provider examples, Canvas, server setup and data flow](docs/SETUP.md)
- [Optional shared Dify gateway](gateway/DEPLOYMENT.md)
- [MIT license](LICENSE)

For development, install the [Python test dependencies](docs/SETUP.md#documents-and-tests), then run `npm run check` and `npm test`. Please use synthetic files and omit credentials when reporting an issue.
