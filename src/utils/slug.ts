export function slugifyTopic(topic: string): string {
  const cleaned = topic
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);

  return cleaned || 'whiteboard-explainer';
}

export const slugify = slugifyTopic;
