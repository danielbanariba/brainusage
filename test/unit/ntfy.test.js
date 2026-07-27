import {describe, expect, test} from 'bun:test';

import {createNtfyPublisher} from '../../shared/core/ntfy.js';

function createRecorder() {
    const calls = [];
    const postFn = (url, options) => {
        calls.push({url, options});
    };
    return {calls, postFn};
}

describe('ntfy publisher', () => {
    test('posts to server/topic with a Title header and the body', () => {
        const {calls, postFn} = createRecorder();
        const ntfy = createNtfyPublisher({topic: 'brainusage-abc', postFn});

        const sent = ntfy.publish('Claude session reset', 'Back to 100% available');

        expect(sent).toBe(true);
        expect(calls).toHaveLength(1);
        expect(calls[0].url).toBe('https://ntfy.sh/brainusage-abc');
        expect(calls[0].options.method).toBe('POST');
        expect(calls[0].options.headers.Title).toBe('Claude session reset');
        expect(calls[0].options.body).toBe('Back to 100% available');
    });

    test('uses a custom server and strips trailing slashes', () => {
        const {calls, postFn} = createRecorder();
        const ntfy = createNtfyPublisher({
            server: 'https://ntfy.example.com/',
            topic: 'my-topic',
            postFn,
        });

        ntfy.publish('x', 'y');

        expect(calls[0].url).toBe('https://ntfy.example.com/my-topic');
    });

    test('does nothing when the topic is empty or whitespace', () => {
        const {calls, postFn} = createRecorder();
        const ntfy = createNtfyPublisher({topic: '   ', postFn});

        const sent = ntfy.publish('x', 'y');

        expect(sent).toBe(false);
        expect(calls).toHaveLength(0);
    });

    test('does nothing when no postFn is provided', () => {
        const ntfy = createNtfyPublisher({topic: 'brainusage-abc'});

        expect(ntfy.publish('x', 'y')).toBe(false);
    });
});
