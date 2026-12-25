import { describe, expect, it } from 'vitest';
import { LogErrorScanner, isErrorLine, runFailed, scanLog } from './logErrors';

describe('isErrorLine', () => {
  it('reads logcat lines by their level, not by the word "error"', () => {
    expect(isErrorLine('I/flutter (13655): receiveDataWhenStatusError: true')).toBe(false);
    expect(isErrorLine('I/flutter (13655): error: something the app printed')).toBe(false);
    expect(isErrorLine('W/System  (13655): Exception thrown')).toBe(false);
    expect(
      isErrorLine('E/FlutterSecureStorage(13655): java.lang.IllegalArgumentException: bad base-64'),
    ).toBe(true);
    expect(isErrorLine('F/libc    ( 1234): Fatal signal 11 (SIGSEGV)')).toBe(true);
  });

  it('finds compile, build and JS errors by content', () => {
    expect(isErrorLine("lib/main.dart:12:3: Error: Expected ';' after this.")).toBe(true);
    expect(isErrorLine('FAILURE: Build failed with an exception.')).toBe(true);
    expect(isErrorLine('src/App.tsx(4,7): error TS2322: Type mismatch')).toBe(true);
    expect(isErrorLine('TypeError: Cannot read properties of undefined')).toBe(true);
    expect(isErrorLine('npm ERR! code ELIFECYCLE')).toBe(true);
    expect(isErrorLine('Performing hot reload...')).toBe(false);
    expect(isErrorLine('receiveDataWhenStatusError: true')).toBe(false);
  });
});

describe('LogErrorScanner', () => {
  it('groups a Flutter error box into one block', () => {
    const { blocks, failure } = scanLog(
      [
        'I/flutter ( 1): ══╡ EXCEPTION CAUGHT BY WIDGETS LIBRARY ╞═══════════',
        'I/flutter ( 1): The following assertion was thrown building Foo:',
        'I/flutter ( 1): RenderFlex overflowed by 42 pixels.',
        'I/flutter ( 1): ════════════════════════════════════════════════════',
        'I/flutter ( 1): fine afterwards',
      ].join('\n'),
    );
    expect(blocks).toHaveLength(1);
    expect(blocks[0]!.text).toContain('RenderFlex overflowed');
    expect(blocks[0]!.text).not.toContain('fine afterwards');
    expect(failure).toBeNull();
  });

  it('joins consecutive lines of the same logcat tag and stack frames', () => {
    const { blocks } = scanLog(
      [
        'E/FlutterSecureStorage(13655): EncryptedSharedPreferences initialization failed.',
        'E/FlutterSecureStorage(13655): java.lang.IllegalArgumentException: bad base-64',
        'I/flutter (13655): receiveDataWhenStatusError: true',
        'Unhandled Exception: Bad state: No element',
        '#0      List.first (dart:core-patch/growable_array.dart:343:5)',
        '#1      main (package:app/main.dart:10:3)',
        'I/flutter (13655): next',
      ].join('\n'),
    );
    expect(blocks).toHaveLength(2);
    expect(blocks[0]!.text.split('\n')).toHaveLength(2);
    expect(blocks[1]!.text).toContain('#1      main');
  });

  it('counts the same error again instead of repeating it, across process ids', () => {
    const { blocks } = scanLog('E/Foo( 1): boom\nI/x( 1): ok\nE/Foo( 2): boom\nI/x( 1): ok\n');
    expect(blocks).toHaveLength(1);
    expect(blocks[0]!.count).toBe(2);
  });

  it('reads lines split across chunks', () => {
    const s = new LogErrorScanner();
    s.feed('I/flutter (1): ok\nE/Fo');
    expect(s.blocks).toHaveLength(0);
    s.feed('o(1): boom\n');
    s.end();
    expect(s.blocks.map((b) => b.text)).toEqual(['E/Foo(1): boom']);
  });

  it('notes the first line that says the run failed', () => {
    const { failure } = scanLog(
      "lib/main.dart:3:1: Error: Undefined name 'x'.\nFAILURE: Build failed with an exception.\nBUILD FAILED in 4s\n",
    );
    expect(failure).toBe('FAILURE: Build failed with an exception.');
    expect(scanLog('Lost connection to device.\n').failure).toBe('Lost connection to device.');
    expect(scanLog('E/Foo(1): boom\n').failure).toBeNull();
  });
});

describe('runFailed', () => {
  const base = { failure: null, exited: false, exitCode: null, stoppedByUser: false };
  it('fails on a failure line or an exit with an error code', () => {
    expect(runFailed({ ...base, failure: 'BUILD FAILED' })).toBe(true);
    expect(runFailed({ ...base, exited: true, exitCode: 1 })).toBe(true);
    expect(runFailed({ ...base, exited: true, exitCode: 0 })).toBe(false);
    expect(runFailed(base)).toBe(false);
  });
  it('is never a failure when the user stopped it', () => {
    expect(runFailed({ ...base, exited: true, exitCode: 143, stoppedByUser: true })).toBe(false);
    expect(runFailed({ ...base, failure: 'Lost connection to device.', stoppedByUser: true })).toBe(
      false,
    );
  });
});
