// Types of fake-claude-server.mjs (a fake of claude.ai's shared artifacts, for tests).

export interface FakeClaudeArtifactOptions {
  /** The page id (`/artifact/<id>`); default: a new one. */
  id?: string;
  /** The live version (`/_f/<ver>/`); default: a new one. */
  version?: string;
  /**
   * Files of the version, by path (`project/canvas.json`, `project/deck.json`, …), as they were written: the listing
   * gives their size and sha256, and an HTML file is served with `CLAUDE_RUNTIME` right after its `<head>` (at its very
   * start when it has none).
   */
  files?: Record<string, string | Buffer>;
  /** Uploads at `/_blob/<id>`: their bytes and media type. */
  blobs?: Record<string, { bytes: string | Buffer; type: string }>;
  /** `false`: no Claude editor files (`index.html`, `SKILL.md`, `artifact-type/app.js`) beside the project. */
  editor?: boolean;
  /**
   * A page of one file: `_files.json` refuses (403, claude.ai's "Unavailable" page) and `/_f/<ver>/` serves this
   * document (`text/html`); `files` and `editor` are not used.
   */
  document?: string | Buffer;
  /** The content origin answers this status for everything instead (an artifact not shared publicly: 403). */
  current?: number;
}

export interface FakeClaudeArtifact {
  id: string;
  /** The uuid its page names (`data-frame-uuid`). */
  uuid: string;
  version: string;
  /** Its page, `<origin>/artifact/<id>`: what a copy names as `copied_from`. */
  pageUrl: string;
  /** The page with a `#page-…` fragment, as claude.ai's Share menu copies it. */
  link: string;
  /** Its content origin (`http://127.0.0.1:<port>`), as the page names it. */
  frame: string;
}

export interface FakeClaudeRequest {
  /** `page`: claude.ai's artifact page; `content`: a content origin. */
  at: 'page' | 'content';
  /** The page id of the artifact it was for, or null (an id the fake does not know). */
  artifact: string | null;
  method: string;
  path: string;
  /** It carried an `authorization` header. */
  auth: boolean;
  /** It carried a cookie. */
  cookie: boolean;
}

export interface FakeClaudeServer {
  /** The origin of the artifact pages (`/artifact/<id>`, `/code/artifact/<id>`). */
  origin: string;
  /** Every request made to the pages and the content origins. */
  requests: FakeClaudeRequest[];
  /** Serves an artifact from a content origin of its own. */
  add(options?: FakeClaudeArtifactOptions): Promise<FakeClaudeArtifact>;
  close(): Promise<void>;
}

/** What the fake puts right after the `<head>` of every HTML file it serves of a version (or at its start), as claude.ai puts its runtime. */
export const CLAUDE_RUNTIME: string;

export function startFakeClaudeServer(): Promise<FakeClaudeServer>;
