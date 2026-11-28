import { PublicUser, UserRole } from './auth.types';

export interface ProjectOwnerDTO {
  id: string;
  name: string;
  email: string;
  role: UserRole;
}

export interface ProjectDTO {
  id: string;
  key: string;
  name: string;
  description: string;
  owner: ProjectOwnerDTO;
  archived: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface ProjectMemberDTO {
  user: PublicUser;
  joinedAt: Date;
}

export interface ProjectDetailDTO extends ProjectDTO {
  members: ProjectMemberDTO[];
}
