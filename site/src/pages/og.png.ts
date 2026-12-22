import type { APIRoute } from 'astro';
import sharp from 'sharp';
import { landing } from '../i18n/landing';

export const GET: APIRoute = async () => {
  const { platform, headline, secondLine } = landing.en;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630">
    <rect width="1200" height="630" fill="#101010"/>
    <g fill="#fafafa" font-family="sans-serif" font-weight="bold">
      <rect x="76" y="78" width="36" height="36"/>
      <text x="132" y="115" font-size="54">Kivri</text>
      <text x="70" y="320" font-size="94">${headline}</text>
      <text x="70" y="426" font-size="94">${secondLine}<tspan fill="#ff5c00">.</tspan></text>
      <text x="76" y="554" font-size="36" font-weight="normal" fill="#c6c6c6">${platform}</text>
    </g>
  </svg>`;
  const image = await sharp(Buffer.from(svg)).png().toBuffer();
  return new Response(new Uint8Array(image), { headers: { 'Content-Type': 'image/png' } });
};
