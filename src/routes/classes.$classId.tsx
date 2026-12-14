import { createFileRoute, Outlet } from '@tanstack/react-router';

export const Route = createFileRoute('/classes/$classId')({ component: Outlet });
