import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const RUN_ID = /^[a-z0-9][a-z0-9-]{2,63}$/;

export async function writeRunReport(dir: string, runId: string, lines: string[]): Promise<string> {
  if (!RUN_ID.test(runId)) throw new Error(`invalid run id: ${runId}`);
  await mkdir(dir, { recursive: true });
  const file = join(dir, `${runId}.md`);
  const body = lines.length === 0 ? '_No findings._' : lines.map((line) => `- ${line}`).join('\n');
  await writeFile(file, `# Run ${runId}\n\n${body}\n`, 'utf8');
  return file;
}
