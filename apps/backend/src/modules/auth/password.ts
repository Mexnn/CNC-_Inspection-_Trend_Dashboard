type PasswordUser = { passwordHash: string; isActive: boolean };

export async function authenticatePassword(password: string, user: PasswordUser | null, dummyHash: string, compare: (password: string, hash: string) => Promise<boolean>): Promise<boolean> {
  const valid = await compare(password, user?.passwordHash ?? dummyHash);
  return Boolean(user?.isActive && valid && Buffer.byteLength(password, 'utf8') <= 72);
}
