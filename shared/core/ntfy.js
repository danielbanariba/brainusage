const DEFAULT_SERVER = 'https://ntfy.sh';

export function createNtfyPublisher(options = {}) {
    const rawServer = typeof options.server === 'string' && options.server.trim().length > 0
        ? options.server.trim()
        : DEFAULT_SERVER;
    const server = rawServer.replace(/\/+$/, '');
    const topic = typeof options.topic === 'string' ? options.topic.trim() : '';
    const postFn = typeof options.postFn === 'function' ? options.postFn : null;

    function publish(title, body) {
        if (!topic || !postFn)
            return false;

        postFn(`${server}/${topic}`, {
            method: 'POST',
            headers: {
                'Title': title,
                'Content-Type': 'text/plain; charset=utf-8',
            },
            body: body ?? '',
        });

        return true;
    }

    return {publish};
}
