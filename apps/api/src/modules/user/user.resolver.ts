import { gql } from "graphql-tag";
import type { GraphQLContext } from "../../graphql/context.js";
import { UserRepository } from "./user.repository.js";
import { UserService } from "./user.service.js";

const userTypeDefs = gql`
  type User {
    id: ID!
    email: String!
    name: String
    createdAt: String!
    updatedAt: String!
  }

  extend type Query {
    me: User
  }

  type Mutation
`;

const userResolvers = {
  Query: {
    me: async (_parent: unknown, _args: unknown, context: GraphQLContext) => {
      const userRepository = new UserRepository(context.prisma);
      const userService = new UserService(userRepository);
      return userService.getMe(context.userId);
    },
  },
};

export { userResolvers, userTypeDefs };
