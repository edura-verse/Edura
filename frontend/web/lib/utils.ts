import { type ClassValue, clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

/** shadcn's class helper, used by the Watermelon components. */
export const cn = (...inputs: ClassValue[]) => twMerge(clsx(inputs));
