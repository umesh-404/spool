import type { ComponentChildren } from 'preact';

const Icon = ({ children }: { children: ComponentChildren }) => (
  <svg class="icon" viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    {children}
  </svg>
);

export const PauseIcon = () => <Icon><path d="M7 4.5v11M13 4.5v11" /></Icon>;
export const ResumeIcon = () => <Icon><path d="M6.5 4.2v11.6L15.5 10z" /></Icon>;
export const RetryIcon = () => <Icon><path d="M15.8 11.5A6 6 0 1 1 14.6 6L16 7.4M16 3.8v3.6h-3.6" /></Icon>;
export const CloseIcon = () => <Icon><path d="m5.5 5.5 9 9M14.5 5.5l-9 9" /></Icon>;
export const FolderIcon = () => <Icon><path d="M2.8 15.5v-11h5l1.7 2h7.7v9z" /></Icon>;
export const PlayIcon = () => <Icon><path d="M3 4.5h14v11H3zM8.6 7.8v4.4l3.6-2.2z" /></Icon>;
export const SettingsIcon = () => <Icon><path d="M3 6h7M14 6h3M3 14h3M10 14h7" /><circle cx="12" cy="6" r="2" /><circle cx="8" cy="14" r="2" /></Icon>;
export const Mark = () => (
  <svg class="mark" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">
    <path d="M2 4h20v16H2z" fill="none" stroke="currentColor" stroke-width="1.8" />
    <path d="M2 9h13v11H2z" fill="var(--yellow)" stroke="currentColor" stroke-width="1.8" />
  </svg>
);
