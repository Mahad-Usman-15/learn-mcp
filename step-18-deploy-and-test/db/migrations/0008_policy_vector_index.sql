CREATE INDEX policy_passages_embedding_hnsw
  ON sales.policy_passages USING hnsw (embedding public.vector_cosine_ops);
