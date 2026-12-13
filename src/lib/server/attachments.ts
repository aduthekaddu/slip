import type { TransactionSql } from 'postgres';
import { markers, type Attachment } from '../images.ts';
import { uuid } from './http.ts';
import { parseMarkdown } from './markdown.ts';
import type { Nodes } from 'mdast';

export function parseImages(input: unknown, source: string, markdown: boolean) {
  if (!Array.isArray(input) || input.length > 8) return null;
  const images: Attachment[] = [];
  const ids = new Set<string>();
  for (const item of input) {
    if (!item || !Number.isSafeInteger(item.slot) || typeof item.alt !== 'string') return null;
    const { slot, alt, imageId, fileId, digest } = item;
    if (typeof imageId === 'string' && uuid.test(imageId) && Object.keys(item).length === 3)
      images.push({ slot, alt, imageId });
    else if (
      typeof fileId === 'string' &&
      uuid.test(fileId) &&
      typeof digest === 'string' &&
      /^[0-9a-f]{64}$/.test(digest) &&
      Object.keys(item).length === 4
    )
      images.push({ slot, alt, fileId, digest });
    else return null;
    ids.add(imageId ?? fileId);
  }
  if (!images.length) return [];
  if (ids.size !== images.length || new Set(images.map((i) => i.slot)).size !== images.length) return null;
  const positions = new Set<number>();
  function visit(node: Nodes) {
    if (node.type === 'image' && node.position) positions.add(node.position.start.offset!);
    if ('children' in node) node.children.forEach(visit);
  }
  if (markdown) parseMarkdown(source).forEach(visit);
  const matched = markers(source).filter(
    (m) => (!markdown || positions.has(m.position)) && images.some((i) => i.slot === m.slot),
  );
  if (
    matched.length !== images.length ||
    matched.some((m, i) => m.slot !== images[i].slot || m.alt !== images[i].alt)
  )
    return null;
  return images.map((image, i) => ({ ...image, position: matched[i].position, ending: matched[i].ending }));
}
export type Manifest = NonNullable<ReturnType<typeof parseImages>>;

export async function validateStages(
  sql: TransactionSql,
  owner: string,
  requestId: string,
  images: Manifest,
  share: string | null,
  base: number | null,
) {
  if (!images.length) return null;
  const stages =
    await sql`select file_id,digest from slip.staged_uploads where owner_id=${owner} and request_id=${requestId}
  and share_id is not distinct from ${share} and base is not distinct from ${base} and state='ready' and lease_until>slip.policy_now() order by file_id for update`;
  const missing: number[] = [];
  for (const item of images) {
    if (item.imageId) {
      if (
        !share ||
        !(
          await sql`select 1 from slip.version_images where share_id=${share} and version=${base} and image_id=${item.imageId}`
        ).length
      )
        return { code: 'invalid' as const, fields: { images: 'invalid' as const } };
    } else if (!stages.some((row) => row.file_id === item.fileId && row.digest === item.digest))
      missing.push(item.slot);
  }
  return missing.length ? { code: 'upload_required' as const, slots: missing } : null;
}

export async function promote(
  sql: TransactionSql,
  owner: string,
  requestId: string,
  images: Manifest,
  share: string,
  version: number,
) {
  for (const image of images) {
    let id = image.imageId;
    if (!id) {
      const [stored] =
        await sql`with ready as (delete from slip.staged_uploads where owner_id=${owner} and request_id=${requestId} and file_id=${image.fileId!} and state='ready' returning *)
    insert into slip.screenshots(share_id,object_key,digest,width,height,bytes,mime)
    select ${share},object_key,digest,width,height,bytes,mime from ready returning id`;
      id = stored.id;
    }
    await sql`insert into slip.version_images(share_id,version,slot,image_id,position,ending,alt)
    values(${share},${version},${image.slot},${id!},${image.position},${image.ending},${image.alt})`;
  }
}
