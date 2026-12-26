export type GraphQLErrorItem = {
  message?: string;
  extensions?: { code?: string };
};

export type GraphQLResponse<T> = {
  data?: T;
  errors?: GraphQLErrorItem[];
};
