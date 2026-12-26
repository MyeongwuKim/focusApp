import type { User } from "@prisma/client";
import { UserRepository } from "./user.repository.js";

export class UserService {
  constructor(private readonly userRepository: UserRepository) {}

  async getMe(userId: string | null): Promise<User | null> {
    if (!userId) {
      return null;
    }

    return this.userRepository.findById(userId);
  }
}
