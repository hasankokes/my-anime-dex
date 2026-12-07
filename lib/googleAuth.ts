// Web uses Supabase's redirect flow; native Google sign-in is in googleAuth.native.ts.
export const isNativeGoogleAvailable = () => false;

export const signInWithGoogleNative = async (): Promise<string | null> => null;

export const signOutGoogleNative = async () => { };
