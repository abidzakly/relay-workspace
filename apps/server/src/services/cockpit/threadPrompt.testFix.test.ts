import { describe, expect, it } from 'vitest';
import { testFixPrompt } from './threadPrompt';

describe('testFixPrompt', () => {
  it('gives the description and the marked areas of each finding', () => {
    const text = testFixPrompt({
      card: { title: 'Profile', url: null },
      branch: 'feat/profile',
      mrOpen: true,
      findings: [
        {
          id: 'f1',
          title: 'Save stays off',
          severity: 'major',
          acText: null,
          description: 'Only after the name changes.\nNot on first load.',
          steps: '',
          expected: '',
          actual: 'See @merah-1',
          screenshotPath: null,
          imagePaths: ['/ws/a.png', '/ws/a-marked.png'],
          markedImages: [
            {
              image: '/ws/a.png',
              marked: '/ws/a-marked.png',
              size: { width: 1000, height: 2000 },
              marks: [
                {
                  id: 'merah-1',
                  color: 'red',
                  tool: 'box',
                  points: [
                    [0.1, 0.1],
                    [0.2, 0.3],
                  ],
                },
              ],
            },
          ],
        },
      ],
    });
    expect(text).toContain(
      '   Description:\n     Only after the name changes.\n     Not on first load.',
    );
    expect(text).toContain(
      '     - @merah-1: red box on /ws/a.png, x 100–200, y 200–600 of 1000×2000 px; labelled "merah-1" in /ws/a-marked.png',
    );
  });

  it('says nothing about marks when there are none', () => {
    const text = testFixPrompt({
      card: { title: 'Profile', url: null },
      branch: 'b',
      mrOpen: true,
      findings: [
        {
          id: 'f1',
          title: 't',
          severity: 'minor',
          acText: null,
          steps: '',
          expected: '',
          actual: '',
          screenshotPath: null,
        },
      ],
    });
    expect(text).not.toContain('Marked areas');
    expect(text).not.toContain('Description:');
  });
});
