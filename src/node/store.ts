// Reading and writing a project on the local disk (CLI only).
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseProject, PROJECT_FILE, serializeProject, type Inbox, type ProjectData } from '../core/index.ts';

/** Local working state that is not published (gitignored). */
export const STATE_DIR = '.frontpage';
const INBOX_CACHE = 'inbox.json';

export const projectFile = (dir: string) => path.join(dir, PROJECT_FILE);

export function loadProject(dir: string): { data: ProjectData; warnings: string[] } {
  const file = projectFile(dir);
  if (!existsSync(file)) {
    throw new Error(`No ${PROJECT_FILE} in ${dir}. Run "frontpage init" to create a site, or use --dir.`);
  }
  const result = parseProject(readFileSync(file, 'utf8'));
  // Picks without an id (older files) just got one; save so it stays the same next time.
  if (result.assignedIds) saveProject(dir, result.data);
  return result;
}

/** Writes atomically so an interrupted save never leaves a half-written file. */
function writeAtomic(file: string, content: string) {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, content);
  renameSync(tmp, file);
}

export function saveProject(dir: string, data: ProjectData) {
  writeAtomic(projectFile(dir), serializeProject(data));
}

export function saveInboxCache(dir: string, inbox: Inbox) {
  mkdirSync(path.join(dir, STATE_DIR), { recursive: true });
  writeAtomic(path.join(dir, STATE_DIR, INBOX_CACHE), JSON.stringify(inbox));
}

export function loadInboxCache(dir: string): Inbox | null {
  const file = path.join(dir, STATE_DIR, INBOX_CACHE);
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as Inbox;
  } catch {
    return null;
  }
}
