import fs from 'node:fs';
import path from 'node:path';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

function readBuildId(): string {
  try {
    const buildIdPath = path.join(process.cwd(), '.next', 'BUILD_ID');
    const id = fs.readFileSync(buildIdPath, 'utf8').trim();
    if (id) return id;
  } catch {
    /* dev or missing BUILD_ID */
  }
  return process.env.NEXT_PUBLIC_APP_VERSION || 'dev';
}

export async function GET() {
  const version = readBuildId();
  return NextResponse.json(
    { version },
    {
      status: 200,
      headers: {
        'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
        Pragma: 'no-cache',
      },
    },
  );
}
