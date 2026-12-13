import { readFileSync } from 'node:fs';

/** Reads the key from .env: either a bare line or TWELVEDATA_API_KEY=... . Never log the result. */
export function readKey(): string {
  // A hosting service can provide the key as an environment variable instead of .env.
  const fromEnvironment = process.env.TWELVEDATA_API_KEY?.trim();
  if (fromEnvironment) return fromEnvironment;
  let text: string;
  try {
    text = readFileSync('.env', 'utf8');
  } catch {
    throw new Error('No API key: set TWELVEDATA_API_KEY or create a .env file');
  }
  const lines = text
    .replace(/^﻿/, '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));
  const named = lines.find((line) => /^(export\s+)?TWELVE_?DATA_API_KEY\s*=/.test(line));
  const raw = named ? named.slice(named.indexOf('=') + 1) : lines.length === 1 ? lines[0] : '';
  const key = raw.trim().replace(/^["']|["']$/g, '');
  if (!/^[A-Za-z0-9]+$/.test(key)) throw new Error('No usable API key found in .env');
  return key;
}
