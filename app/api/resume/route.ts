import { createHmac, timingSafeEqual } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';

// Serves the private résumé PDF only through short-lived signed links.
// The PDF lives in a private GitHub repo; this route reads it with a server-side
// token, so neither the file nor the token is ever public. A link is
// /api/resume?exp=<unix seconds>&sig=<hex HMAC-SHA256 of "resume:<exp>">,
// signed with RESUME_SIGNING_SECRET, and expires within MAX_TTL seconds.
//
// Env: RESUME_SIGNING_SECRET, RESUME_GITHUB_TOKEN (read-only, that repo only),
//      RESUME_GITHUB_REPO ("owner/name"), RESUME_GITHUB_PATH (file path in the repo).

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_TTL = 600;
const FILENAME = 'Kyra_Ezikeuzor_Resume.pdf';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

function deny(status: number) {
  return new NextResponse(null, {
    status,
    headers: { ...cors, 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' },
  });
}

function sign(exp: number, secret: string) {
  return createHmac('sha256', secret).update(`resume:${exp}`).digest('hex');
}

function validSignature(exp: number, sig: string, secret: string) {
  const expected = Buffer.from(sign(exp, secret), 'hex');
  const given = Buffer.from(sig, 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: cors });
}

export async function GET(request: NextRequest) {
  const secret = process.env.RESUME_SIGNING_SECRET;
  const token = process.env.RESUME_GITHUB_TOKEN;
  const repo = process.env.RESUME_GITHUB_REPO;
  const path = process.env.RESUME_GITHUB_PATH || FILENAME;
  if (!secret || !token || !repo) return deny(503);

  const exp = Number(request.nextUrl.searchParams.get('exp'));
  const sig = request.nextUrl.searchParams.get('sig') || '';
  const now = Math.floor(Date.now() / 1000);
  if (!Number.isInteger(exp) || exp < now || exp > now + MAX_TTL || !/^[0-9a-f]{64}$/.test(sig)) {
    return deny(403);
  }
  if (!validSignature(exp, sig, secret)) return deny(403);

  const upstream = await fetch(
    `https://api.github.com/repos/${repo}/contents/${encodeURIComponent(path)}`,
    {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github.raw',
        'X-GitHub-Api-Version': '2022-11-28',
      },
      cache: 'no-store',
    }
  );
  if (!upstream.ok) return deny(502);

  return new NextResponse(await upstream.arrayBuffer(), {
    status: 200,
    headers: {
      ...cors,
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="${FILENAME}"`,
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex',
    },
  });
}
