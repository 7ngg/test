import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Floor Plan Generator',
  description:
    'Describe a home, draw the site, and generate scored floor plans with walls, doors and windows.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
