import * as React from '@theia/core/shared/react';
export interface ProjectButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> { variant?: 'primary' | 'secondary' | 'danger'; }
/** One action-button contract for project views; navigation links use BackLink. */
export function ProjectButton({variant='secondary',className='',type='button',...props}:ProjectButtonProps):React.ReactElement {
    return <button {...props} type={type} className={`project-button project-button-${variant} ${className}`.trim()}/>;
}
