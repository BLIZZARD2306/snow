# SNOW

**An AI app factory.** Describe the app you want in chat, and a team of AI agents plans it, builds it, checks it and hands you the files. You can preview it in the browser, download it, or ship it to GitHub and Vercel in one click.

SNOW runs on your own computer, with your own model keys. Nothing is sent anywhere you didn't set up.

![How SNOW turns a request into an app](docs/orchestration-flow-v2.svg)

## How it works

1. **The Curator** talks with you and turns your idea into a plan: a "grocery list" of what each role has to build.
2. **The Librarian** (built-in rules, no AI) checks the list, fixes role names, and adds the planning, testing and security steps every project needs.
3. **The Manager** writes the blueprint every page and endpoint must follow, then runs the steps in order.
4. **The Builder** builds the app phase by phase (design, backend, frontend), and specialists such as QA and Cybersecurity review it.
5. **You** preview the result, ask for changes in chat, and ship it when you're happy.

Every role's instructions are a **nametag** you can read and edit. New workspaces start with Curator, Manager, Frontend and Backend.

## Requirements

- **Node.js 22.13 or newer** ([nodejs.org](https://nodejs.org))
- **An AI model** SNOW can call. Any OpenAI-compatible API works (OpenAI, OpenRouter, Google Gemini, Groq and others), or a model running on your computer with [Ollama](https://ollama.com) or [LM Studio](https://lmstudio.ai).

Windows, macOS and Linux all work.

## Get started

```bash
git clone https://github.com/BLIZZARD2306/snow.git
cd snow
npm install
npm run dev
```

Then open **http://localhost:5173**.

The first `npm run dev` sets everything up for you: it creates `.dev.vars` with a random key that encrypts the API keys you save, and it creates the local database. Later runs only apply new database changes.

### Add a model

Open **Agent box → Add model**, paste your provider's base URL, model ID and API key, and save. A model marked **General** is used for chat and for any role without its own model. Add more models and assign them to roles when you want specialists.

To use **Ollama or LM Studio**, uncomment `SNOW_ALLOW_LOCAL_MODELS=1` in `.dev.vars` and restart `npm run dev`.

## Optional extras

### Ship to GitHub and Vercel

In **Tools → Services**, add GitHub with a [fine-grained personal access token](https://github.com/settings/personal-access-tokens/new):

- **Repository access:** All repositories (SNOW creates a new repository for each project)
- **Repository permissions:** Administration, Contents and Pull requests set to **Read and write**

For Vercel, add a Vercel token in Tools, and install [Vercel's GitHub app](https://github.com/apps/vercel) with access to all repositories.

Then open a finished project, press **⋯ → Push**. The first push creates the repository, puts the site live on Vercel and links the two. After that, every change you ask for in chat opens its own branch and pull request, so your main branch only changes when you merge.

### Connect your own notes (RAG)

SNOW can search a local notes store while it plans and builds. Copy `connector/.env.example` to `connector/.env`, fill in your paths, run `node connector/local-rag.mjs`, and paste the key it prints into **Connections**. See [connector/README.md](connector/README.md).

### Tools for your agents

In **Tools** you can connect any HTTPS endpoint (a webhook, your own API, Zapier, Make or n8n) as a tool, and connect MCP servers such as GitHub and Supabase. Give a tool to a role under **Abilities** in Nametags. Anything that can change something waits for your approval first.

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Sets up keys and the database if needed, then starts SNOW at http://localhost:5173 |
| `npm run setup` | Only the setup step |
| `npm run build` | Builds the production version |
| `npm start` | Runs the built version locally |
| `npm run lint` | Checks the code |
| `npm run db:generate` | Creates a database migration after you change `src/db/schema.ts` |

## Project layout

```
src/
  app/            pages and API routes (the URLs)
  agents/         the agent team: nametags, tools, agent box, agent logic
  components/     the workspace screens
  lib/            factory, preview, templates and integrations (GitHub, Vercel, keys)
  db/schema.ts    the database tables
drizzle/          database migrations, applied by npm run setup
connector/        optional local helper for notes (RAG) and one-click installs
scripts/          setup, dev and test scripts
```

## Your data

Everything you create (projects, chats, models, nametags) lives in a local database in `.wrangler/`. Your API keys are encrypted with the key in `.dev.vars`. Both stay on your computer, and both are ignored by git.

## License

[MIT](LICENSE)
