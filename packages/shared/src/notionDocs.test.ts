import { describe, expect, it } from 'vitest';
import {
  notionEnvVars,
  extractNotionMentions,
  notionLabelFor,
  notionLinksIn,
  parseNotionRef,
  renameNotionMention,
} from './notionDocs';

const ID = '1a2b3c4d5e6f47a8b9c0d1e2f3a4b5c6';
const DASHED = '1a2b3c4d-5e6f-47a8-b9c0-d1e2f3a4b5c6';

describe('parseNotionRef', () => {
  it('reads a bare or dashed page id', () => {
    expect(parseNotionRef(ID)).toEqual({ pageId: DASHED });
    expect(parseNotionRef(` ${DASHED.toUpperCase()} `)).toEqual({ pageId: DASHED });
  });

  it('reads the id at the end of a page link', () => {
    expect(parseNotionRef(`https://www.notion.so/acme/Login-spec-${ID}`)).toEqual({
      pageId: DASHED,
    });
    expect(parseNotionRef(`https://acme.notion.site/Spec-${ID}?pvs=4`)).toEqual({
      pageId: DASHED,
    });
  });

  it('prefers the peeked page of a database link', () => {
    const db = 'ffffffffffffffffffffffffffffffff';
    expect(parseNotionRef(`https://www.notion.so/${db}?v=abc&p=${ID}`)).toEqual({
      pageId: DASHED,
    });
  });

  it('refuses other sites and text without an id', () => {
    expect(parseNotionRef(`https://example.com/${ID}`)).toBeNull();
    expect(parseNotionRef('https://www.notion.so/acme')).toBeNull();
    expect(parseNotionRef('hello')).toBeNull();
    expect(parseNotionRef('')).toBeNull();
  });
});

describe('notionLinksIn', () => {
  it('finds each linked page once, without trailing punctuation', () => {
    const text = `See https://www.notion.so/Spec-${ID}. and again https://notion.so/${ID}`;
    expect(notionLinksIn(text)).toEqual([
      { url: `https://www.notion.so/Spec-${ID}`, pageId: DASHED },
    ]);
  });
});

describe('labels', () => {
  it('slugs the title, keeps labels unique, numbers untitled docs', () => {
    expect(notionLabelFor('Login Spec / v2', [])).toBe('login-spec-v2');
    expect(notionLabelFor('Login Spec', ['login-spec'])).toBe('login-spec-2');
    expect(notionLabelFor('', ['notion-1'])).toBe('notion-2');
    expect(notionLabelFor(null, [])).toBe('notion-1');
  });

  it('extracts and renames @notion mentions', () => {
    expect(extractNotionMentions('Use @notion:prd and (@notion:api-spec). not a@notion:x')).toEqual(
      ['prd', 'api-spec'],
    );
    expect(renameNotionMention('see @notion:prd, @notion:prd-2', 'prd', 'spec')).toBe(
      'see @notion:spec, @notion:prd-2',
    );
  });
});

describe('notionEnvVars', () => {
  it('maps the Notion connection to the env nts reads', () => {
    expect(notionEnvVars({ token: 't', dataSourceId: 'ds', version: '2025-09-03' })).toEqual({
      NOTION_TOKEN: 't',
      NOTION_DATA_SOURCE_ID: 'ds',
      NOTION_VERSION: '2025-09-03',
    });
    expect(notionEnvVars({ token: 't' })).toEqual({ NOTION_TOKEN: 't' });
    expect(notionEnvVars(null)).toEqual({});
  });
});
