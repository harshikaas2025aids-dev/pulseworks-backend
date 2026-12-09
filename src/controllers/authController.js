import { User } from '../models/User.js';
import { Workspace } from '../models/Workspace.js';
import { AppError } from '../utils/AppError.js';
import { AUTH_COOKIE_NAME, getAuthCookieOptions, signAuthToken } from '../utils/jwt.js';
import { recordActivity } from '../services/activityService.js';

function slugifyWorkspace(name) {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'pulseworks-workspace';
}

export async function register(req, res, next) {
  try {
    const { name, email, password, workspaceName } = req.body;

    const existingUser = await User.findOne({ email });
    if (existingUser) {
      return next(new AppError('An account with this email already exists.', 409));
    }

    const cleanWorkspaceName = workspaceName?.trim() || 'PulseWorks Workspace';
    const slug = slugifyWorkspace(cleanWorkspaceName);

    let workspace = await Workspace.findOne({ slug });
    let assignedRole = 'member';

    if (!workspace) {
      workspace = await Workspace.create({
        name: cleanWorkspaceName,
        slug,
      });
      assignedRole = 'admin';
    } else {
      const existingCount = await User.countDocuments({ workspace: workspace._id });
      if (existingCount === 0) {
        assignedRole = 'admin';
      }
    }

    const user = await User.create({
      name,
      email,
      password,
      role: assignedRole,
      workspace: workspace._id,
      jobTitle: assignedRole === 'admin' ? 'Workspace Administrator' : 'Team Member',
    });

    if (!workspace.owner && assignedRole === 'admin') {
      workspace.owner = user._id;
      await workspace.save();
    }

    await user.populate('workspace', 'name slug settings');

    const token = signAuthToken(user);
    res.cookie(AUTH_COOKIE_NAME, token, getAuthCookieOptions());

    const io = req.app.get('io');
    await recordActivity({
      workspace: workspace._id,
      actor: user._id,
      action: 'user_joined',
      summary: `${user.name} joined ${workspace.name} as ${assignedRole}`,
      targetUser: user._id,
      io,
    });

    return res.status(201).json({
      success: true,
      message: 'Account created successfully.',
      user,
    });
  } catch (error) {
    return next(error);
  }
}

export async function login(req, res, next) {
  try {
    const { email, password } = req.body;

    const user = await User.findOne({ email })
      .select('+password')
      .populate('workspace', 'name slug settings');

    if (!user || !(await user.comparePassword(password))) {
      return next(new AppError('Invalid email or password.', 401));
    }

    if (!user.isActive) {
      return next(
        new AppError('Your account has been deactivated. Please contact an administrator.', 403)
      );
    }

    user.lastSeenAt = new Date();
    await user.save();

    const token = signAuthToken(user);
    res.cookie(AUTH_COOKIE_NAME, token, getAuthCookieOptions());

    return res.status(200).json({
      success: true,
      message: 'Logged in successfully.',
      user: user.toJSON(),
    });
  } catch (error) {
    return next(error);
  }
}

export async function logout(_req, res) {
  const cookieOpts = getAuthCookieOptions();
  res.clearCookie(AUTH_COOKIE_NAME, {
    httpOnly: cookieOpts.httpOnly,
    secure: cookieOpts.secure,
    sameSite: cookieOpts.sameSite,
    path: cookieOpts.path,
  });

  return res.status(200).json({
    success: true,
    message: 'Logged out successfully.',
  });
}

export async function getMe(req, res) {
  return res.status(200).json({
    success: true,
    user: req.user,
  });
}
