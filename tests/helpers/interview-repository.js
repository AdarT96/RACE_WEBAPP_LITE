import { readFile } from 'node:fs/promises';

// The browser interview repository, unchanged, against the installed Firestore SDK.
const url = new URL('../../frontend/js/interview-repository.js', import.meta.url);
const source = (await readFile(url, 'utf8'))
  .replace(/from 'https:\/\/www.gstatic.com\/firebasejs\/[^']+'/g, `from '${import.meta.resolve('firebase/firestore')}'`)
  .replace(/from '(\.\/[^']+)'/g, (_, path) => `from '${new URL(path, url).href}'`);
export const { createInterviewRepository } = await import(`data:text/javascript;base64,${Buffer.from(source + '\n//# sourceURL=interview-repository.test.js').toString('base64')}`);
