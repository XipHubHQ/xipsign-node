/**
 * Five answers hold a credential of their own: the address a signing request's document is read
 * at, a sealed copy's address, a signing session's embed_url and a draft's prepare_url, each of
 * which reads or opens what it names with no key, and a new webhook's signing secret. The object
 * that holds one prints it as * in console.log and util.inspect. console.dir and console.table,
 * which ask Node for every object's own members, show it. The member itself is unchanged, and
 * JSON.stringify writes it, since an answer is handed on as JSON; a copy you make of the object
 * prints as any object does. React's development build warns of the symbol that does this where
 * such an object is passed from a server component to a client one, and the value still arrives:
 * pass the member you need.
 */

/** The method Node's util.inspect asks an object for what to print. */
const PRINTED = Symbol.for('nodejs.util.inspect.custom');

/** The members of an answer, or of an object in one. */
type Members = Record<string, unknown>;

/** The client's response transformer: hands each answer on, its credential hidden from print. */
export function hideCredentials(data: unknown): Promise<unknown> {
  const answer = data as Members;
  hide(answer, 'secret');
  hide(answer, 'embed_url');
  hide(answer, 'prepare_url');
  // A sealed copy's address comes beside the time it ends. A webhook's own address doesn't.
  if (typeof answer['expires_at'] === 'string') hide(answer, 'url');
  const documents = answer['documents'];
  if (Array.isArray(documents)) {
    for (const document of documents as Members[]) hide(document['link'], 'url');
  }
  return Promise.resolve(data);
}

/** Has `holder` print `member` as *, where it is an object that holds it as text. */
function hide(holder: unknown, member: string): void {
  if (typeof holder !== 'object' || holder === null) return;
  if (typeof (holder as Members)[member] !== 'string') return;
  // Not enumerable, so the object's members stay the answer's own.
  Object.defineProperty(holder, PRINTED, {
    configurable: true,
    value: () => ({ ...(holder as Members), [member]: '*' }),
  });
}
