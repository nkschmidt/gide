import * as React from '@theia/core/shared/react';

export interface ChatMessageInputProps extends Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'defaultValue' | 'onChange'> {
    value: string;
    onValueChange(value: string): void;
}

/** React must commit edits in its input event, independently of widget refresh/persistence. */
export function ChatMessageInput({ value, onValueChange, ...attributes }: ChatMessageInputProps): React.ReactElement {
    const [text, setText] = React.useState(value);
    React.useLayoutEffect(() => { setText(value); }, [value]);
    return <textarea {...attributes} value={text} onChange={event => {
        const next = event.currentTarget.value;
        setText(next);
        onValueChange(next);
    }} />;
}
