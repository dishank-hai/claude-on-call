/**
 * GitHub SDK Client
 * Native integration using Octokit for repository operations
 */

import { Octokit } from '@octokit/rest';
import type {
  IntegrationContext,
  GitHubPullRequest,
  GitHubDeployment,
  ToolDefinition,
} from '../types';

// Mock data for development
const MOCK_PR: GitHubPullRequest = {
  number: 1234,
  html_url: 'https://github.com/example/repo/pull/1234',
  title: 'fix: resolve memory leak in DataProcessor',
  body: 'This PR fixes the OutOfMemoryError by implementing proper resource cleanup.',
  state: 'open',
  merged: false,
  head: {
    ref: 'fix/incident-P123456-memory-leak',
    sha: 'abc123def456',
  },
  base: {
    ref: 'main',
  },
};

const MOCK_DEPLOYMENTS: GitHubDeployment[] = [
  {
    id: 1,
    sha: 'abc123def456',
    ref: 'main',
    environment: 'production',
    created_at: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
    updated_at: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
    statuses_url: 'https://api.github.com/repos/example/repo/deployments/1/statuses',
  },
  {
    id: 2,
    sha: 'def456ghi789',
    ref: 'main',
    environment: 'production',
    created_at: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
    updated_at: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
    statuses_url: 'https://api.github.com/repos/example/repo/deployments/2/statuses',
  },
];

export class GitHubClient {
  private octokit: Octokit | null = null;
  private db: D1Database;
  private useMocks: boolean;
  private appId: string;
  private privateKey: string;

  constructor(context: IntegrationContext) {
    this.appId = context.apiKeys.github.appId;
    this.privateKey = context.apiKeys.github.privateKey;
    this.db = context.db;
    this.useMocks = context.useMocks;

    if (!this.useMocks) {
      this.octokit = new Octokit({
        auth: this.privateKey, // In real impl, would use app auth
      });
    }
  }

  /**
   * Create a fix PR for an incident
   */
  async createFixPR(options: {
    owner: string;
    repo: string;
    incidentId: string;
    title: string;
    body: string;
    files: Array<{ path: string; content: string }>;
    baseBranch?: string;
  }): Promise<GitHubPullRequest> {
    const baseBranch = options.baseBranch ?? 'main';
    const branchName = `fix/incident-${options.incidentId}-${Date.now()}`;

    if (this.useMocks) {
      return {
        ...MOCK_PR,
        title: options.title,
        body: options.body,
        head: { ref: branchName, sha: 'mock-sha' },
      };
    }

    if (!this.octokit) {
      throw new Error('GitHub client not initialized');
    }

    // 1. Get base branch SHA
    const { data: baseBranchData } = await this.octokit.repos.getBranch({
      owner: options.owner,
      repo: options.repo,
      branch: baseBranch,
    });

    // 2. Create new branch
    await this.octokit.git.createRef({
      owner: options.owner,
      repo: options.repo,
      ref: `refs/heads/${branchName}`,
      sha: baseBranchData.commit.sha,
    });

    // 3. Create/update files
    for (const file of options.files) {
      // Check if file exists
      let existingSha: string | undefined;
      try {
        const { data: existingFile } = await this.octokit.repos.getContent({
          owner: options.owner,
          repo: options.repo,
          path: file.path,
          ref: branchName,
        });
        if ('sha' in existingFile) {
          existingSha = existingFile.sha;
        }
      } catch {
        // File doesn't exist, will create
      }

      await this.octokit.repos.createOrUpdateFileContents({
        owner: options.owner,
        repo: options.repo,
        path: file.path,
        message: `fix: ${options.title}`,
        content: Buffer.from(file.content).toString('base64'),
        branch: branchName,
        sha: existingSha,
      });
    }

    // 4. Create PR
    const prBody = `${options.body}

---

**Incident:** ${options.incidentId}

🤖 *Created by Claude on Call*`;

    const { data: pr } = await this.octokit.pulls.create({
      owner: options.owner,
      repo: options.repo,
      title: options.title,
      body: prBody,
      head: branchName,
      base: baseBranch,
    });

    return {
      number: pr.number,
      html_url: pr.html_url,
      title: pr.title,
      body: pr.body ?? '',
      state: pr.state as 'open' | 'closed',
      merged: pr.merged,
      head: {
        ref: pr.head.ref,
        sha: pr.head.sha,
      },
      base: {
        ref: pr.base.ref,
      },
    };
  }

  /**
   * Get recent deployments for a repo
   */
  async getRecentDeployments(options: {
    owner: string;
    repo: string;
    environment?: string;
    limit?: number;
  }): Promise<GitHubDeployment[]> {
    if (this.useMocks) {
      let filtered = MOCK_DEPLOYMENTS;
      if (options.environment) {
        filtered = filtered.filter(d => d.environment === options.environment);
      }
      return filtered.slice(0, options.limit ?? 10);
    }

    if (!this.octokit) {
      throw new Error('GitHub client not initialized');
    }

    const { data: deployments } = await this.octokit.repos.listDeployments({
      owner: options.owner,
      repo: options.repo,
      environment: options.environment,
      per_page: options.limit ?? 10,
    });

    return deployments.map(d => ({
      id: d.id,
      sha: d.sha,
      ref: d.ref,
      environment: d.environment ?? 'unknown',
      created_at: d.created_at,
      updated_at: d.updated_at,
      statuses_url: d.statuses_url,
    }));
  }

  /**
   * Get file content from a repo
   */
  async getFileContent(options: {
    owner: string;
    repo: string;
    path: string;
    ref?: string;
  }): Promise<string> {
    if (this.useMocks) {
      return `// Mock content for ${options.path}\n// This is placeholder content for development`;
    }

    if (!this.octokit) {
      throw new Error('GitHub client not initialized');
    }

    const { data } = await this.octokit.repos.getContent({
      owner: options.owner,
      repo: options.repo,
      path: options.path,
      ref: options.ref,
    });

    if ('content' in data && data.encoding === 'base64') {
      return Buffer.from(data.content, 'base64').toString('utf-8');
    }

    throw new Error('Unable to get file content');
  }

  /**
   * Get blame information for a file
   */
  async getFileBlame(options: {
    owner: string;
    repo: string;
    path: string;
    startLine?: number;
    endLine?: number;
  }): Promise<BlameResult[]> {
    if (this.useMocks) {
      return [
        {
          commit: { sha: 'abc123', message: 'Initial commit', author: 'dev@example.com', date: new Date().toISOString() },
          lines: { start: 1, end: 50 },
        },
      ];
    }

    if (!this.octokit) {
      throw new Error('GitHub client not initialized');
    }

    // Use GraphQL for blame data
    const query = `
      query($owner: String!, $repo: String!, $path: String!) {
        repository(owner: $owner, name: $repo) {
          object(expression: "HEAD") {
            ... on Commit {
              blame(path: $path) {
                ranges {
                  startingLine
                  endingLine
                  commit {
                    oid
                    message
                    author {
                      email
                      date
                    }
                  }
                }
              }
            }
          }
        }
      }
    `;

    const result = await this.octokit.graphql<BlameQueryResult>(query, {
      owner: options.owner,
      repo: options.repo,
      path: options.path,
    });

    const ranges = result.repository?.object?.blame?.ranges ?? [];
    let filtered = ranges;

    if (options.startLine !== undefined && options.endLine !== undefined) {
      filtered = ranges.filter(
        r => r.endingLine >= options.startLine! && r.startingLine <= options.endLine!
      );
    }

    return filtered.map(r => ({
      commit: {
        sha: r.commit.oid,
        message: r.commit.message,
        author: r.commit.author.email,
        date: r.commit.author.date,
      },
      lines: {
        start: r.startingLine,
        end: r.endingLine,
      },
    }));
  }

  /**
   * Search code in a repository
   */
  async searchCode(options: {
    owner: string;
    repo: string;
    query: string;
    limit?: number;
  }): Promise<CodeSearchResult[]> {
    if (this.useMocks) {
      return [
        {
          path: 'src/service/DataProcessor.java',
          url: 'https://github.com/example/repo/blob/main/src/service/DataProcessor.java',
          matches: [
            { line: 142, content: '    throw new OutOfMemoryError("Java heap space");' },
          ],
        },
      ];
    }

    if (!this.octokit) {
      throw new Error('GitHub client not initialized');
    }

    const { data } = await this.octokit.search.code({
      q: `${options.query} repo:${options.owner}/${options.repo}`,
      per_page: options.limit ?? 10,
    });

    return data.items.map(item => ({
      path: item.path,
      url: item.html_url,
      matches: item.text_matches?.map(m => ({
        line: 0, // Line number not available in search results
        content: m.fragment ?? '',
      })) ?? [],
    }));
  }

  /**
   * Get commit details
   */
  async getCommit(options: {
    owner: string;
    repo: string;
    sha: string;
  }): Promise<CommitDetails> {
    if (this.useMocks) {
      return {
        sha: options.sha,
        message: 'Mock commit message',
        author: { name: 'Developer', email: 'dev@example.com', date: new Date().toISOString() },
        files: [
          { filename: 'src/service/DataProcessor.java', status: 'modified', additions: 10, deletions: 5 },
        ],
      };
    }

    if (!this.octokit) {
      throw new Error('GitHub client not initialized');
    }

    const { data } = await this.octokit.repos.getCommit({
      owner: options.owner,
      repo: options.repo,
      ref: options.sha,
    });

    return {
      sha: data.sha,
      message: data.commit.message,
      author: {
        name: data.commit.author?.name ?? 'Unknown',
        email: data.commit.author?.email ?? 'unknown@example.com',
        date: data.commit.author?.date ?? new Date().toISOString(),
      },
      files: data.files?.map(f => ({
        filename: f.filename ?? '',
        status: f.status ?? 'modified',
        additions: f.additions ?? 0,
        deletions: f.deletions ?? 0,
      })) ?? [],
    };
  }
}

// Types
interface BlameQueryResult {
  repository?: {
    object?: {
      blame?: {
        ranges: Array<{
          startingLine: number;
          endingLine: number;
          commit: {
            oid: string;
            message: string;
            author: {
              email: string;
              date: string;
            };
          };
        }>;
      };
    };
  };
}

interface BlameResult {
  commit: {
    sha: string;
    message: string;
    author: string;
    date: string;
  };
  lines: {
    start: number;
    end: number;
  };
}

interface CodeSearchResult {
  path: string;
  url: string;
  matches: Array<{
    line: number;
    content: string;
  }>;
}

interface CommitDetails {
  sha: string;
  message: string;
  author: {
    name: string;
    email: string;
    date: string;
  };
  files: Array<{
    filename: string;
    status: string;
    additions: number;
    deletions: number;
  }>;
}

// Tool definitions for Claude
export const githubTools: ToolDefinition[] = [
  {
    name: 'github_create_pr',
    description: 'Create a pull request with a fix for an incident. Creates a new branch, commits files, and opens a PR. Requires approval.',
    input_schema: {
      type: 'object',
      properties: {
        owner: {
          type: 'string',
          description: 'Repository owner (org or username)',
        },
        repo: {
          type: 'string',
          description: 'Repository name',
        },
        incident_id: {
          type: 'string',
          description: 'Associated incident ID for tracking',
        },
        title: {
          type: 'string',
          description: 'PR title (use conventional commit format)',
        },
        body: {
          type: 'string',
          description: 'PR description explaining the fix',
        },
        files: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              path: { type: 'string', description: 'File path in repo' },
              content: { type: 'string', description: 'New file content' },
            },
            required: ['path', 'content'],
          },
          description: 'Files to create or update',
        },
        base_branch: {
          type: 'string',
          description: 'Base branch (default: main)',
        },
      },
      required: ['owner', 'repo', 'incident_id', 'title', 'body', 'files'],
    },
  },
  {
    name: 'github_get_deployments',
    description: 'Get recent deployments for a repository. Useful for identifying recent changes that may have caused issues.',
    input_schema: {
      type: 'object',
      properties: {
        owner: {
          type: 'string',
          description: 'Repository owner',
        },
        repo: {
          type: 'string',
          description: 'Repository name',
        },
        environment: {
          type: 'string',
          description: 'Filter by environment (e.g., production, staging)',
        },
        limit: {
          type: 'number',
          description: 'Maximum deployments to return (default: 10)',
        },
      },
      required: ['owner', 'repo'],
    },
  },
  {
    name: 'github_get_file',
    description: 'Get the content of a file from a repository.',
    input_schema: {
      type: 'object',
      properties: {
        owner: {
          type: 'string',
          description: 'Repository owner',
        },
        repo: {
          type: 'string',
          description: 'Repository name',
        },
        path: {
          type: 'string',
          description: 'File path in the repository',
        },
        ref: {
          type: 'string',
          description: 'Branch, tag, or commit SHA (default: main)',
        },
      },
      required: ['owner', 'repo', 'path'],
    },
  },
  {
    name: 'github_get_blame',
    description: 'Get git blame information for a file to understand who changed which lines.',
    input_schema: {
      type: 'object',
      properties: {
        owner: {
          type: 'string',
          description: 'Repository owner',
        },
        repo: {
          type: 'string',
          description: 'Repository name',
        },
        path: {
          type: 'string',
          description: 'File path',
        },
        start_line: {
          type: 'number',
          description: 'Start line number',
        },
        end_line: {
          type: 'number',
          description: 'End line number',
        },
      },
      required: ['owner', 'repo', 'path'],
    },
  },
  {
    name: 'github_search_code',
    description: 'Search for code patterns in a repository.',
    input_schema: {
      type: 'object',
      properties: {
        owner: {
          type: 'string',
          description: 'Repository owner',
        },
        repo: {
          type: 'string',
          description: 'Repository name',
        },
        query: {
          type: 'string',
          description: 'Search query',
        },
        limit: {
          type: 'number',
          description: 'Maximum results (default: 10)',
        },
      },
      required: ['owner', 'repo', 'query'],
    },
  },
  {
    name: 'github_get_commit',
    description: 'Get details about a specific commit including changed files.',
    input_schema: {
      type: 'object',
      properties: {
        owner: {
          type: 'string',
          description: 'Repository owner',
        },
        repo: {
          type: 'string',
          description: 'Repository name',
        },
        sha: {
          type: 'string',
          description: 'Commit SHA',
        },
      },
      required: ['owner', 'repo', 'sha'],
    },
  },
];
