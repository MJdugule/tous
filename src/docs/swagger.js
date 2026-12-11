const successResponse = (dataSchema) => ({
  type: 'object',
  required: ['success', 'data'],
  properties: {
    success: { type: 'boolean', example: true },
    data: { $ref: `#/components/schemas/${dataSchema}` }
  }
});

const errorResponse = {
  type: 'object',
  required: ['success', 'message'],
  properties: {
    success: { type: 'boolean', example: false },
    message: { type: 'string' },
    errors: {
      type: 'array',
      items: { type: 'string' }
    }
  }
};

const jsonRequest = (schema) => ({
  required: true,
  content: {
    'application/json': {
      schema: { $ref: `#/components/schemas/${schema}` }
    }
  }
});

const jsonResponse = (description, schema) => ({
  description,
  content: {
    'application/json': {
      schema: { $ref: `#/components/schemas/${schema}` }
    }
  }
});

const idParameter = (name) => ({
  name, in: 'path', required: true,
  schema: { type: 'string', pattern: '^[a-fA-F0-9]{24}$' },
  description: `MongoDB ${name}.`
});

export const swaggerSpec = {
  openapi: '3.0.3',
  info: {
    title: 'Tous API',
    version: '1.0.0',
    description: `HTTP API for authentication, profiles, pools, and calls.

### Socket.IO
Connect to the same origin with an access token in \`auth.token\` or the Authorization Bearer header. Emit \`room:join\` with \`{poolId}\` and listen for \`room:joined\`, \`room:waiting_update\`, and \`room:error\`. A waiting-room seat is released on leave or disconnect; a started-room member can reconnect by joining again.

At 30 minutes before the pool starts, early waiting members are removed and must upload a selfie before rejoining. Rooms start after the pool starts once five men and five women have joined. Each room has five ten-minute rounds. Listen for \`call:round\`, fetch ICE servers, and use \`call:ready\`, \`call:offer\`, \`call:answer\`, and \`call:ice\` to signal the current partner. On reconnect, use the current round in \`room:joined\`; the timer does not restart.

Pools close when the last active room finishes, or 30 minutes after the scheduled start if no room has started. Incomplete waiting rooms are closed. Registration and joining stop once the pool is completed.

**Server events**

| Event | Payload |
| --- | --- |
| \`room:joined\` | \`{roomId, roomNumber, status, maleCount, femaleCount, totalUsers, reconnectedToStarted, round?}\` |
| \`room:waiting_update\` | \`{roomId, roomNumber, status, maleCount, femaleCount, totalUsers}\` |
| \`room:started\` | \`{roomId, roomNumber, startsAt}\` |
| \`room:selfie_required\`, \`room:closed\`, \`room:completed\` | \`{poolId, roomId}\` |
| \`room:error\` | \`{message, statusCode}\` |
| \`pool:activated\` | \`{poolId, title, status}\` |
| \`pool:completed\` | \`{poolId, status}\` |
| \`call:round\` | \`{roomId, round, startsAt, endsAt, partnerId, initiator}\` |
| \`call:error\` | \`{code, message}\` |
| \`match:created\` | \`{roomId, userIds}\` |

**WebRTC signalling**: Emit \`call:ready\` with \`{roomId, round}\`; emit \`call:offer\` or \`call:answer\` with \`{roomId, round, body: {type, sdp}}\`; emit \`call:ice\` with \`{roomId, round, body: {candidate, sdpMid?, sdpMLineIndex?, usernameFragment?}}\`. The same event is relayed to the current partner with an added \`senderId\`. Round numbers are one-based; stale-round signals are rejected. The WebRTC audio stream itself does not go through Socket.IO.

The FCM data payload contains \`event\` (\`pool:selfie_window\` or \`call:round\`), \`poolId\`, \`expiresAt\`, and, for rounds, \`roomId\` and \`round\` (all strings). Delivery requires Firebase and device configuration; native call screens are client-side work. Full Socket.IO schemas are also available in the \`x-socketio\` extension of this specification.`
  },
  servers: [{ url: `http://localhost:${process.env.PORT || 5000}` }],
  tags: [
    { name: 'Auth', description: 'Account authentication and verification' },
    { name: 'Profile', description: 'Authenticated user profile retrieval and updates' },
    { name: 'Pools', description: 'Pool discovery, creation, registration, and selfies' },
    { name: 'Calls', description: 'WebRTC ICE credentials' },
    { name: 'Matches', description: 'Likes and mutual matches' },
    { name: 'Devices', description: 'Push notification device tokens' }
  ],
  paths: {
    '/': {
      get: {
        summary: 'Check the API server',
        responses: {
          200: {
            description: 'Server response.',
            content: { 'text/plain': { schema: { type: 'string', example: 'API is running with JavaScript and MongoDB!' } } }
          }
        }
      }
    },
    '/api/auth/signin': {
      post: {
        tags: ['Auth'],
        summary: 'Sign in to a verified account',
        requestBody: jsonRequest('SignInDTO'),
        responses: {
          200: jsonResponse('Signed in successfully.', 'SignInSuccessResponseDTO'),
          400: jsonResponse('The request body is invalid.', 'ErrorResponseDTO'),
          401: jsonResponse('The email or password is incorrect.', 'ErrorResponseDTO'),
          403: jsonResponse('The account email has not been verified.', 'ErrorResponseDTO'),
          500: jsonResponse('An unexpected sign-in error occurred.', 'ErrorResponseDTO')
        }
      }
    },
    '/api/auth/refresh': {
      post: {
        tags: ['Auth'],
        summary: 'Rotate the refresh token and issue a new access token',
        requestBody: jsonRequest('RefreshTokenDTO'),
        responses: {
          200: jsonResponse('Tokens refreshed successfully.', 'RefreshSuccessResponseDTO'),
          400: jsonResponse('The request body is invalid.', 'ErrorResponseDTO'),
          401: jsonResponse('The refresh token is invalid, expired, or already used.', 'ErrorResponseDTO'),
          500: jsonResponse('An unexpected token refresh error occurred.', 'ErrorResponseDTO')
        }
      }
    },
    '/api/auth/signout': {
      post: {
        tags: ['Auth'],
        summary: 'Revoke the supplied refresh token',
        requestBody: jsonRequest('RefreshTokenDTO'),
        responses: {
          200: jsonResponse('Signed out successfully.', 'SignOutSuccessResponseDTO'),
          400: jsonResponse('The request body is invalid.', 'ErrorResponseDTO'),
          500: jsonResponse('An unexpected sign-out error occurred.', 'ErrorResponseDTO')
        }
      }
    },
    '/api/auth/signup': {
      post: {
        tags: ['Auth'],
        summary: 'Create a pending account and dispatch a verification code',
        requestBody: jsonRequest('SignupDTO'),
        responses: {
          200: jsonResponse('Signup accepted.', 'SignupSuccessResponseDTO'),
          400: jsonResponse('Signup could not be completed.', 'ErrorResponseDTO')
        }
      }
    },
    '/api/auth/verify-email': {
      post: {
        tags: ['Auth'],
        summary: 'Verify an account email using its one-time code',
        requestBody: jsonRequest('VerifyEmailDTO'),
        responses: {
          200: jsonResponse('Email verified successfully.', 'VerifyEmailSuccessResponseDTO'),
          400: jsonResponse('The verification request could not be completed.', 'ErrorResponseDTO')
        }
      }
    },
    '/api/profile': {
      get: {
        tags: ['Profile'],
        security: [{ bearerAuth: [] }],
        summary: 'Get the authenticated user profile',
        responses: {
          200: jsonResponse('Profile retrieved successfully.', 'ProfileResponseDTO'),
          400: jsonResponse('The authenticated user profile was not found.', 'ErrorResponseDTO'),
          401: jsonResponse('A valid access token is required.', 'ErrorResponseDTO'),
          500: jsonResponse('Unable to retrieve the profile.', 'ErrorResponseDTO')
        }
      },
      patch: {
        tags: ['Profile'],
        security: [{ bearerAuth: [] }],
        summary: 'Update the authenticated user profile',
        description: 'fullName, gender, and aboutYou are required even for a PATCH. Account and security fields such as email, role, verification state, and password are not accepted.',
        requestBody: jsonRequest('UpdateProfileDTO'),
        responses: {
          200: jsonResponse('Profile updated successfully.', 'UpdateProfileResponseDTO'),
          400: jsonResponse('The update is invalid or the profile was not found.', 'ErrorResponseDTO'),
          401: jsonResponse('A valid access token is required.', 'ErrorResponseDTO'),
          500: jsonResponse('Unable to update the profile.', 'ErrorResponseDTO')
        }
      }
    },
    '/api/pools/available': {
      get: {
        tags: ['Pools'],
        security: [{ bearerAuth: [] }],
        summary: 'List pools available to the authenticated user',
        description: 'Returns upcoming and active pools, excluding the pool in which the user currently has a room membership. Each result includes the first open room, member count, and whether a selfie was submitted in the current window. This flag does not imply biometric verification.',
        responses: {
          200: jsonResponse('Available pools and current room details.', 'AvailablePoolsResponseDTO'),
          401: jsonResponse('A valid access token is required.', 'ErrorResponseDTO'),
          500: jsonResponse('Unable to load available pools.', 'ErrorResponseDTO')
        }
      }
    },
    '/api/pools': {
      post: {
        tags: ['Pools'],
        security: [{ bearerAuth: [] }],
        summary: 'Create a pool',
        description: 'Pool pricing uses a boolean isPaid field and a numeric price. A free pool may omit price or set it to zero. A paid pool requires price greater than zero.',
        requestBody: jsonRequest('CreatePoolDTO'),
        responses: {
          201: jsonResponse('Pool created.', 'PoolResponseDTO'),
          400: jsonResponse('Pool details are invalid.', 'ErrorResponseDTO'),
          401: jsonResponse('A valid access token is required.', 'ErrorResponseDTO'),
          500: jsonResponse('Unable to create pool.', 'ErrorResponseDTO')
        }
      }
    },
    '/api/pools/{poolId}/register': {
      post: {
        tags: ['Pools'],
        security: [{ bearerAuth: [] }],
        summary: 'Register the authenticated user for a pool',
        description: 'Requires a complete profile. Free registrations are confirmed immediately; paid registrations remain pending and return a payment reference. No payment-provider callback is currently registered. Registration is allowed before and during a pool until it closes. No request body is required.',
        parameters: [idParameter('poolId')],
        responses: {
          200: jsonResponse('Registration created or returned.', 'RegisterPoolResponseDTO'),
          401: jsonResponse('A valid access token is required.', 'ErrorResponseDTO'),
          400: jsonResponse('The ID or profile is invalid, or the pool has ended.', 'ErrorResponseDTO'),
          404: jsonResponse('Pool not found.', 'ErrorResponseDTO'),
          500: jsonResponse('Unable to register for the pool.', 'ErrorResponseDTO')
        }
      }
    },
    '/api/pools/registered': {
      get: {
        tags: ['Pools'],
        security: [{ bearerAuth: [] }],
        summary: 'List pools registered by the authenticated user',
        description: 'Returns confirmed free or paid registrations, including completed pools. Pending registrations are excluded. Includes selfie state, waiting-room eligibility, pool details, and current room when present.',
        responses: {
          200: jsonResponse('Registered pools.', 'RegisteredPoolsResponseDTO'),
          401: jsonResponse('A valid access token is required.', 'ErrorResponseDTO'),
          500: { description: 'Unable to load registered pools; the response is handled by Express error handling.' }
        }
      }
    },
    '/api/pools/{poolId}/selfie': {
      post: {
        tags: ['Pools'],
        security: [{ bearerAuth: [] }],
        summary: 'Upload a selfie for a pool',
        description: 'Submit the raw JPEG, PNG, or WebP image as the request body, not multipart form data. Maximum 5 MB. Accepted from 30 minutes before the pool starts until it ends, for confirmed registrations only. Images are stored privately; this does not verify liveness or identity.',
        parameters: [idParameter('poolId')],
        requestBody: {
          required: true,
          content: {
            'image/jpeg': { schema: { type: 'string', format: 'binary' } },
            'image/png': { schema: { type: 'string', format: 'binary' } },
            'image/webp': { schema: { type: 'string', format: 'binary' } }
          }
        },
        responses: {
          200: jsonResponse('Selfie saved.', 'SelfieUploadResponseDTO'),
          400: jsonResponse('Invalid pool ID or image.', 'ErrorResponseDTO'),
          401: jsonResponse('A valid access token is required.', 'ErrorResponseDTO'),
          403: jsonResponse('The selfie window has not opened or registration is not confirmed.', 'ErrorResponseDTO'),
          404: jsonResponse('Pool not found.', 'ErrorResponseDTO'),
          409: jsonResponse('The pool is completed.', 'ErrorResponseDTO'),
          413: jsonResponse('Image exceeds the size limit.', 'ErrorResponseDTO'),
          415: jsonResponse('Unsupported image content type or encoding.', 'ErrorResponseDTO'),
          500: jsonResponse('Unable to save the selfie.', 'ErrorResponseDTO'),
          503: jsonResponse('Private storage is not configured.', 'ErrorResponseDTO')
        }
      }
    },
    '/api/pools/{poolId}/rooms/{roomId}/ice': {
      get: {
        tags: ['Calls'],
        security: [{ bearerAuth: [] }],
        summary: 'Get WebRTC ICE servers',
        description: 'Returns short-lived STUN/TURN credentials for a connected member in a currently active round. The credentials expire after one hour.',
        parameters: [idParameter('poolId'), idParameter('roomId')],
        responses: {
          200: jsonResponse('ICE servers.', 'IceServersResponseDTO'),
          400: jsonResponse('Invalid pool or room ID.', 'ErrorResponseDTO'),
          401: jsonResponse('A valid access token is required.', 'ErrorResponseDTO'),
          403: jsonResponse('A connected membership in an active round is required.', 'ErrorResponseDTO'),
          500: jsonResponse('Unable to configure the call relay.', 'ErrorResponseDTO'),
          503: jsonResponse('TURN is not configured.', 'ErrorResponseDTO')
        }
      }
    },
    '/api/pools/devices': {
      post: {
        tags: ['Devices'],
        security: [{ bearerAuth: [] }],
        summary: 'Register or update an FCM device token',
        description: 'Associates the token with the authenticated user and platform. Register again after the token rotates.',
        requestBody: jsonRequest('DeviceRegistrationDTO'),
        responses: {
          200: jsonResponse('Device registered.', 'SimpleSuccessResponseDTO'),
          400: jsonResponse('Token or platform is invalid.', 'ErrorResponseDTO'),
          401: jsonResponse('A valid access token is required.', 'ErrorResponseDTO'),
          500: jsonResponse('Unable to register the device.', 'ErrorResponseDTO')
        }
      },
      delete: {
        tags: ['Devices'],
        security: [{ bearerAuth: [] }],
        summary: 'Remove an FCM device token',
        description: 'Removes the token only if it belongs to the authenticated user; also succeeds if no matching token exists.',
        requestBody: jsonRequest('DeviceTokenDTO'),
        responses: {
          200: jsonResponse('Device removed or already absent.', 'SimpleSuccessResponseDTO'),
          400: jsonResponse('Token is invalid.', 'ErrorResponseDTO'),
          401: jsonResponse('A valid access token is required.', 'ErrorResponseDTO'),
          500: jsonResponse('Unable to remove the device.', 'ErrorResponseDTO')
        }
      }
    },
    '/api/pools/{poolId}/rooms/{roomId}/likes': {
      post: {
        tags: ['Matches'],
        security: [{ bearerAuth: [] }],
        summary: 'Like a participant from a completed room',
        description: 'The two users must have been paired in the completed room. Repeated likes are accepted. A match is created when both like each other.',
        parameters: [idParameter('poolId'), idParameter('roomId')],
        requestBody: jsonRequest('LikeRequestDTO'),
        responses: {
          200: jsonResponse('Like recorded; matched is true only for mutual likes.', 'LikeResponseDTO'),
          400: jsonResponse('Invalid identifiers or a self-like.', 'ErrorResponseDTO'),
          401: jsonResponse('A valid access token is required.', 'ErrorResponseDTO'),
          403: jsonResponse('The room is not completed or the participants were not paired.', 'ErrorResponseDTO'),
          500: jsonResponse('Unable to record the like.', 'ErrorResponseDTO')
        }
      }
    },
    '/api/pools/matches': {
      get: {
        tags: ['Matches'],
        security: [{ bearerAuth: [] }],
        summary: 'List the authenticated user’s matches',
        responses: {
          200: jsonResponse('Mutual matches, newest first.', 'MatchesResponseDTO'),
          401: jsonResponse('A valid access token is required.', 'ErrorResponseDTO'),
          500: jsonResponse('Unable to load matches.', 'ErrorResponseDTO')
        }
      }
    }
  },
  'x-socketio': {
    description: 'Socket.IO uses the API origin and an access token in auth.token or an Authorization: Bearer header. Events are not HTTP endpoints. Signal events are relayed only to the current partner; the supplied round must be the current one.',
    events: {
      'room:join': {
        direction: 'client-to-server',
        payload: { type: 'object', required: ['poolId'], properties: { poolId: { type: 'string' } } },
        emits: ['room:joined', 'room:error', 'room:waiting_update', 'room:started', 'call:round']
      },
      'room:leave': {
        direction: 'client-to-server',
        description: 'No payload required. Leaving or disconnecting releases an open-room seat; a started-room membership is retained for reconnecting.'
      },
      'room:joined': { direction: 'server-to-client', payload: { $ref: '#/components/schemas/RoomJoinedEvent' } },
      'room:waiting_update': { direction: 'server-to-client', payload: { $ref: '#/components/schemas/RoomWaitingEvent' } },
      'room:started': {
        direction: 'server-to-client',
        payload: {
          type: 'object',
          required: ['roomId', 'roomNumber', 'startsAt'],
          properties: {
            roomId: { type: 'string' },
            roomNumber: { type: 'integer' },
            startsAt: { type: 'string', format: 'date-time' }
          }
        }
      },
      'room:selfie_required': { direction: 'server-to-client', payload: { $ref: '#/components/schemas/PoolRoomEvent' } },
      'room:closed': { direction: 'server-to-client', payload: { $ref: '#/components/schemas/PoolRoomEvent' } },
      'room:completed': { direction: 'server-to-client', payload: { $ref: '#/components/schemas/PoolRoomEvent' } },
      'room:error': { direction: 'server-to-client', payload: { $ref: '#/components/schemas/RoomErrorEvent' } },
      'pool:activated': {
        direction: 'server-to-client',
        payload: { type: 'object', required: ['poolId', 'title', 'status'], properties: {
          poolId: { type: 'string' }, title: { type: 'string' }, status: { type: 'string', enum: ['active'] }
        } }
      },
      'pool:completed': {
        direction: 'server-to-client',
        payload: { type: 'object', required: ['poolId', 'status'], properties: {
          poolId: { type: 'string' }, status: { type: 'string', enum: ['completed'] }
        } }
      },
      'call:round': { direction: 'server-to-client', payload: { $ref: '#/components/schemas/CallRoundEvent' } },
      'call:ready': {
        direction: 'bidirectional',
        description: 'The server adds senderId when relaying to the current partner.',
        payload: { $ref: '#/components/schemas/CallReadyEvent' }
      },
      'call:offer': {
        direction: 'bidirectional',
        description: 'body.type must be offer; the SDP is limited to 64 KiB. The server adds senderId on relay.',
        payload: { $ref: '#/components/schemas/CallDescriptionEvent' }
      },
      'call:answer': {
        direction: 'bidirectional',
        description: 'body.type must be answer; the SDP is limited to 64 KiB. The server adds senderId on relay.',
        payload: { $ref: '#/components/schemas/CallDescriptionEvent' }
      },
      'call:ice': {
        direction: 'bidirectional',
        description: 'The server adds senderId on relay. The candidate body is limited to 8 KiB.',
        payload: { $ref: '#/components/schemas/CallIceEvent' }
      },
      'call:error': { direction: 'server-to-client', payload: { $ref: '#/components/schemas/CallErrorEvent' } },
      'match:created': { direction: 'server-to-client', payload: { $ref: '#/components/schemas/MatchCreatedEvent' } }
    }
  },
  components: {
    securitySchemes: {
      bearerAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT'
      }
    },
    schemas: {
      AuthTokensDTO: {
        type: 'object',
        required: ['accessToken', 'refreshToken', 'tokenType', 'expiresIn'],
        properties: {
          accessToken: { type: 'string' },
          refreshToken: { type: 'string' },
          tokenType: { type: 'string', enum: ['Bearer'] },
          expiresIn: { type: 'integer', description: 'Access-token lifetime in seconds.', example: 900 }
        }
      },
      SignInDTO: {
        type: 'object',
        required: ['email', 'password'],
        properties: {
          email: { type: 'string', format: 'email', example: 'user@example.com' },
          password: { type: 'string', format: 'password', minLength: 1, maxLength: 128 }
        }
      },
      SignInResponseDTO: {
        type: 'object',
        required: ['id', 'fullName', 'email', 'accessToken', 'refreshToken', 'tokenType', 'expiresIn'],
        properties: {
          id: { type: 'string', example: '66510a1ef6a1a2e392e11481' },
          fullName: { type: 'string', example: 'Taylor Example' },
          email: { type: 'string', format: 'email', example: 'user@example.com' },
          accessToken: { type: 'string' },
          refreshToken: { type: 'string' },
          tokenType: { type: 'string', enum: ['Bearer'] },
          expiresIn: { type: 'integer', description: 'Access-token lifetime in seconds.', example: 900 }
        }
      },
      SignInSuccessResponseDTO: {
        type: 'object',
        required: ['success', 'message', 'data'],
        properties: {
          success: { type: 'boolean', example: true },
          message: { type: 'string', example: 'Signin successful' },
          data: { $ref: '#/components/schemas/SignInResponseDTO' }
        }
      },
      RefreshTokenDTO: {
        type: 'object',
        required: ['refreshToken'],
        properties: {
          refreshToken: { type: 'string' }
        }
      },
      RefreshSuccessResponseDTO: successResponse('AuthTokensDTO'),
      SignOutSuccessResponseDTO: {
        type: 'object',
        required: ['success', 'message'],
        properties: {
          success: { type: 'boolean', example: true },
          message: { type: 'string', example: 'Signed out successfully.' }
        }
      },
      SignupDTO: {
        type: 'object',
        required: ['fullName', 'email', 'password', 'confirmPassword', 'gender'],
        properties: {
          fullName: { type: 'string', minLength: 3, maxLength: 100 },
          email: { type: 'string', format: 'email' },
          password: { type: 'string', minLength: 8, maxLength: 128 },
          confirmPassword: { type: 'string', minLength: 8, maxLength: 128 },
          gender: { type: 'string', enum: ['male', 'female'] }
        }
      },
      SignupSuccessResponseDTO: {
        type: 'object',
        required: ['success', 'message', 'data'],
        properties: {
          success: { type: 'boolean', example: true },
          message: { type: 'string', example: 'OTP has been sent to your email address.' },
          data: {
            type: 'object',
            required: ['email'],
            properties: { email: { type: 'string', format: 'email' } }
          }
        }
      },
      VerifyEmailDTO: {
        type: 'object',
        description: 'Use type REGISTRATION to complete account verification and receive tokens. Other nonempty types return an empty data object after OTP validation.',
        required: ['email', 'otp', 'type'],
        properties: {
          email: { type: 'string', format: 'email' },
          otp: { type: 'string', pattern: '^\\d{6}$', example: '123456' },
          type: { type: 'string', example: 'REGISTRATION' }
        }
      },
      VerifiedEmailDTO: {
        type: 'object',
        required: ['id', 'fullName', 'email', 'accessToken', 'refreshToken'],
        properties: {
          id: { type: 'string' },
          email: { type: 'string', format: 'email' },
          fullName: { type: 'string' },
          accessToken: { type: 'string' },
          refreshToken: { type: 'string' },
          tokenType: { type: 'string', enum: ['Bearer'] },
          expiresIn: { type: 'integer', description: 'Access-token lifetime in seconds.' }
        }
      },
      VerifyEmailSuccessResponseDTO: {
        type: 'object',
        required: ['success', 'message', 'data'],
        properties: {
          success: { type: 'boolean', example: true },
          message: { type: 'string', example: 'Email has been verified successfully.' },
          data: {
            description: 'For type REGISTRATION, contains the verified user and tokens; other types return an empty object.',
            oneOf: [{ $ref: '#/components/schemas/VerifiedEmailDTO' }, { type: 'object', maxProperties: 0 }]
          }
        }
      },
      ErrorResponseDTO: errorResponse,
      UpdateProfileDTO: {
        type: 'object',
        additionalProperties: false,
        required: ['fullName', 'gender', 'aboutYou'],
        description: 'fullName, gender, and aboutYou are required. Other profile fields are optional.',
        properties: {
          fullName: { type: 'string', minLength: 2, maxLength: 100 },
          age: { type: 'integer', minimum: 18, maximum: 100 },
          gender: { type: 'string', enum: ['male', 'female'] },
          location: { type: 'string', minLength: 2, maxLength: 100 },
          aboutYou: { type: 'string', minLength: 10, maxLength: 500 },
          interests: {
            type: 'array',
            minItems: 1,
            uniqueItems: true,
            items: { type: 'string', enum: [
              'Music', 'Art', 'Photography', 'Writing', 'Fashion', 'Film & TV',
              'Travel', 'Fitness', 'Cooking', 'Dancing', 'Gaming', 'Reading',
              'Food', 'Night Life', 'Nature', 'Pets', 'Adventure', 'Personal Growth',
              'Technology', 'Business', 'Design', 'Science', 'Entrepreneurship'
            ] }
          },
          relationshipGoal: {
            type: 'string',
            enum: [
              'A long-term relationship',
              'Something casual',
              "Let's see where it goes",
              'Meeting new people'
            ]
          },
          interestedIn: {
            type: 'array',
            minItems: 1,
            uniqueItems: true,
            items: { type: 'string', enum: ['Men', 'Women'] }
          },
          preferredAgeRange: {
            type: 'array',
            minItems: 1,
            uniqueItems: true,
            items: { type: 'string', enum: ['18-25', '26-35', '36-45', '56-65', '66-75'] }
          },
          languages: {
            type: 'array',
            minItems: 1,
            uniqueItems: true,
            items: { type: 'string', enum: ['English', 'German', 'French', 'Spanish', 'others'] }
          },
          drinking: {
            type: 'string',
            enum: ['Never', 'Sometimes', 'Often', 'Prefer not to say']
          },
          smoking: {
            type: 'string',
            enum: ['Never', 'Sometimes', 'Often', 'Prefer not to say']
          },
          pets: {
            type: 'string',
            enum: ['Have pets', 'Love pets', 'No pets', 'Prefer not to say']
          },
          photos: {
            type: 'array',
            minItems: 4,
            maxItems: 4,
            items: { type: 'string', format: 'uri' }
          }
        }
      },
      UserProfileDTO: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          fullName: { type: 'string' },
          email: { type: 'string', format: 'email' },
          gender: { type: 'string', enum: ['male', 'female'], nullable: true },
          age: { type: 'integer', minimum: 18, maximum: 100, nullable: true },
          location: { type: 'string', nullable: true },
          aboutYou: { type: 'string', nullable: true },
          interests: { type: 'array', items: { type: 'string' } },
          relationshipGoal: { type: 'string', nullable: true },
          interestedIn: { type: 'array', items: { type: 'string', enum: ['Men', 'Women'] } },
          preferredAgeRange: { type: 'array', items: { type: 'string' } },
          languages: { type: 'array', items: { type: 'string' } },
          drinking: { type: 'string', nullable: true },
          smoking: { type: 'string', nullable: true },
          pets: { type: 'string', nullable: true },
          photos: { type: 'array', items: { type: 'string', format: 'uri' } },
          isVerified: { type: 'boolean' },
          isProfileComplete: { type: 'boolean' },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' }
        }
      },
      ProfileResponseDTO: successResponse('UserProfileDTO'),
      UpdateProfileResponseDTO: {
        type: 'object',
        required: ['success', 'message', 'data'],
        properties: {
          success: { type: 'boolean', example: true },
          message: { type: 'string', example: 'Profile updated successfully' },
          data: { $ref: '#/components/schemas/UserProfileDTO' }
        }
      },
      CreatePoolDTO: {
        type: 'object',
        required: ['title', 'description', 'imageUrl', 'startsAt', 'isPaid'],
        description: 'A paid pool requires price greater than zero. A free pool may omit price or set it to zero.',
        properties: {
          title: { type: 'string', maxLength: 120 },
          description: { type: 'string', maxLength: 5000 },
          imageUrl: { type: 'string', format: 'uri' },
          startsAt: { type: 'string', format: 'date-time', description: 'Must be in the future.' },
          isPaid: { type: 'boolean' },
          price: { type: 'number', minimum: 0, description: 'Required and greater than zero when isPaid is true.' }
        }
      },
      PoolDTO: {
        type: 'object',
        description: 'Pool model returned by pool endpoints. Available-pool results populate ownerId with name/avatarUrl; the registered-pool response uses its own pool summary.',
        required: ['_id', 'title', 'description', 'imageUrl', 'startsAt', 'isPaid', 'price', 'status', 'ownerId'],
        properties: {
          _id: { type: 'string' },
          title: { type: 'string' },
          description: { type: 'string' },
          imageUrl: { type: 'string', format: 'uri' },
          startsAt: { type: 'string', format: 'date-time' },
          isPaid: { type: 'boolean' },
          price: { type: 'number', minimum: 0 },
          currency: { type: 'string', nullable: true },
          status: { type: 'string', enum: ['upcoming', 'active', 'completed'] },
          ownerId: {
            oneOf: [
              { type: 'string', description: 'Unpopulated owner ObjectId.' },
              { $ref: '#/components/schemas/PoolOwnerDTO' }
            ]
          },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' }
        }
      },
      PoolOwnerDTO: {
        type: 'object',
        properties: {
          _id: { type: 'string' },
          fullName: { type: 'string' },
          name: { type: 'string' },
          avatarUrl: { type: 'string', format: 'uri' }
        }
      },
      PoolResponseDTO: successResponse('PoolDTO'),
      AvailablePoolItemDTO: {
        type: 'object',
        required: ['pool', 'openRoom', 'totalUsersInPool', 'hasVerifiedSelfie'],
        properties: {
          pool: { $ref: '#/components/schemas/PoolDTO' },
          openRoom: {
            allOf: [{ $ref: '#/components/schemas/RoomDTO' }],
            nullable: true,
            description: 'The first open room for the pool, or null if no open room is found.'
          },
          totalUsersInPool: { type: 'integer', minimum: 0 },
          hasVerifiedSelfie: { type: 'boolean' }
        }
      },
      AvailablePoolsResponseDTO: {
        type: 'object',
        required: ['success', 'data'],
        properties: {
          success: { type: 'boolean', example: true },
          data: { type: 'array', items: { $ref: '#/components/schemas/AvailablePoolItemDTO' } }
        }
      },
      PoolVerificationDTO: {
        type: 'object',
        properties: {
          _id: { type: 'string' },
          poolId: { type: 'string' },
          userId: { type: 'string' },
          selfieUrl: { type: 'string', format: 'uri', nullable: true },
          paymentStatus: { type: 'string', enum: ['free', 'pending', 'paid'] },
          paymentReference: { type: 'string', nullable: true },
          amountPaid: { type: 'number', minimum: 0 },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' }
        }
      },
      RegisterPoolResultDTO: {
        type: 'object',
        required: ['requiresPayment'],
        properties: {
          requiresPayment: { type: 'boolean' },
          paymentReference: { type: 'string', description: 'Present for paid pool registrations.' },
          amount: { type: 'number', description: 'Pool price, present for paid pool registrations.' },
          currency: { type: 'string', description: 'Pool currency, defaults to NGN when not configured.' },
          verification: { allOf: [{ $ref: '#/components/schemas/PoolVerificationDTO' }], description: 'Returned for existing confirmed registrations and pending paid registrations; omitted for a newly confirmed free registration.' }
        }
      },
      RegisterPoolResponseDTO: {
        type: 'object',
        required: ['success', 'message', 'data'],
        properties: {
          success: { type: 'boolean', example: true },
          message: { type: 'string', example: 'Successfully registered for pool' },
          data: { $ref: '#/components/schemas/RegisterPoolResultDTO' }
        }
      },
      RegisteredPoolItemDTO: {
        type: 'object',
        required: [
          'verificationId',
          'paymentStatus',
          'registeredAt',
          'hasVerifiedSelfie',
          'canEnterWaitingRoom',
          'pool',
          'currentRoom'
        ],
        properties: {
          verificationId: { type: 'string' },
          paymentStatus: { type: 'string', enum: ['free', 'paid'] },
          registeredAt: { type: 'string', format: 'date-time' },
          hasVerifiedSelfie: { type: 'boolean' },
          canEnterWaitingRoom: { type: 'boolean' },
          pool: {
            type: 'object',
            required: [
              'id', 'title', 'description', 'imageUrl', 'startsAt', 'status',
              'isPaid', 'price', 'currency', 'totalRegisteredUsers', 'owner'
            ],
            properties: {
              id: { type: 'string' },
              title: { type: 'string' },
              description: { type: 'string' },
              imageUrl: { type: 'string', format: 'uri' },
              startsAt: { type: 'string', format: 'date-time' },
              status: { type: 'string', enum: ['upcoming', 'active', 'completed'] },
              isPaid: { type: 'boolean' },
              price: { type: 'number', minimum: 0 },
              currency: { type: 'string' },
              totalRegisteredUsers: { type: 'integer', minimum: 0 },
              owner: { allOf: [{ $ref: '#/components/schemas/PoolOwnerDTO' }], nullable: true }
            }
          },
          currentRoom: {
            allOf: [{ $ref: '#/components/schemas/RegisteredCurrentRoomDTO' }],
            nullable: true
          }
        }
      },
      RegisteredCurrentRoomDTO: {
        type: 'object',
        required: ['roomId', 'roomNumber', 'status', 'maleCount', 'femaleCount'],
        properties: {
          roomId: { type: 'string' },
          roomNumber: { type: 'integer' },
          status: { type: 'string', enum: ['open', 'started', 'completed', 'closed'] },
          maleCount: { type: 'integer', minimum: 0, maximum: 5 },
          femaleCount: { type: 'integer', minimum: 0, maximum: 5 }
        }
      },
      RegisteredPoolsResponseDTO: {
        type: 'object',
        required: ['success', 'data'],
        properties: {
          success: { type: 'boolean', example: true },
          data: { type: 'array', items: { $ref: '#/components/schemas/RegisteredPoolItemDTO' } }
        }
      },
      SimpleSuccessResponseDTO: {
        type: 'object', required: ['success'],
        properties: { success: { type: 'boolean', example: true } }
      },
      SelfieUploadResponseDTO: {
        type: 'object', required: ['success', 'submittedAt'],
        properties: {
          success: { type: 'boolean', example: true },
          submittedAt: { type: 'string', format: 'date-time' }
        }
      },
      IceServersResponseDTO: successResponse('IceServersDTO'),
      IceServersDTO: {
        type: 'object', required: ['iceServers', 'expiresIn'],
        properties: {
          iceServers: {
            type: 'array',
            items: {
              type: 'object', required: ['urls'],
              properties: {
                urls: { type: 'array', items: { type: 'string' } },
                username: { type: 'string', description: 'Present for TURN servers.' },
                credential: { type: 'string', description: 'Present for TURN servers.' }
              }
            }
          },
          expiresIn: { type: 'integer', example: 3600, description: 'Credential lifetime in seconds.' }
        }
      },
      DeviceTokenDTO: {
        type: 'object', required: ['token'],
        properties: { token: { type: 'string', minLength: 1, maxLength: 4096 } }
      },
      DeviceRegistrationDTO: {
        type: 'object', required: ['token', 'platform'],
        properties: {
          token: { type: 'string', minLength: 1, maxLength: 4096 },
          platform: { type: 'string', enum: ['android', 'ios'] }
        }
      },
      LikeRequestDTO: {
        type: 'object', required: ['userId'],
        properties: { userId: { type: 'string', pattern: '^[a-fA-F0-9]{24}$' } }
      },
      LikeResponseDTO: {
        type: 'object', required: ['success', 'data'],
        properties: {
          success: { type: 'boolean', example: true },
          data: {
            oneOf: [
              { type: 'object', required: ['matched'], properties: { matched: { type: 'boolean', enum: [false] } } },
              { type: 'object', required: ['matched', 'roomId', 'userIds'], properties: {
                matched: { type: 'boolean', enum: [true] },
                roomId: { type: 'string' },
                userIds: { type: 'array', minItems: 2, maxItems: 2, items: { type: 'string' } }
              } }
            ]
          }
        }
      },
      MatchesResponseDTO: {
        type: 'object', required: ['success', 'data'],
        properties: {
          success: { type: 'boolean', example: true },
          data: { type: 'array', items: { $ref: '#/components/schemas/MatchDTO' } }
        }
      },
      MatchDTO: {
        type: 'object',
        properties: {
          _id: { type: 'string', description: 'Composite room and participant identifier.' },
          roomId: { type: 'string' },
          users: { type: 'array', items: { type: 'string' } },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' }
        }
      },
      RoomRoundDTO: {
        type: 'object', required: ['startsAt', 'endsAt', 'pairs'],
        properties: {
          startsAt: { type: 'string', format: 'date-time' },
          endsAt: { type: 'string', format: 'date-time' },
          pairs: { type: 'array', items: {
            type: 'object', required: ['maleId', 'femaleId'],
            properties: { maleId: { type: 'string' }, femaleId: { type: 'string' } }
          } }
        }
      },
      RoomWaitingEvent: {
        type: 'object', required: ['roomId', 'roomNumber', 'status', 'maleCount', 'femaleCount', 'totalUsers'],
        properties: {
          roomId: { type: 'string' },
          roomNumber: { type: 'integer' },
          status: { type: 'string', enum: ['open', 'started', 'completed', 'closed'] },
          maleCount: { type: 'integer', minimum: 0, maximum: 5 },
          femaleCount: { type: 'integer', minimum: 0, maximum: 5 },
          totalUsers: { type: 'integer', minimum: 0, maximum: 10 }
        }
      },
      RoomJoinedEvent: {
        allOf: [
          { $ref: '#/components/schemas/RoomWaitingEvent' },
          { type: 'object', required: ['reconnectedToStarted'],
            properties: {
              reconnectedToStarted: { type: 'boolean' },
              round: { allOf: [{ $ref: '#/components/schemas/CallRoundEvent' }], nullable: true,
                description: 'Current round, when present; can be null or omitted outside an active round.' }
            }
          }
        ]
      },
      PoolRoomEvent: {
        type: 'object', required: ['poolId', 'roomId'],
        properties: { poolId: { type: 'string' }, roomId: { type: 'string' } }
      },
      RoomErrorEvent: {
        type: 'object', required: ['message', 'statusCode'],
        properties: { message: { type: 'string' }, statusCode: { type: 'integer' } }
      },
      CallRoundEvent: {
        type: 'object', required: ['roomId', 'round', 'startsAt', 'endsAt', 'partnerId', 'initiator'],
        properties: {
          roomId: { type: 'string' },
          round: { type: 'integer', minimum: 1, maximum: 5 },
          startsAt: { type: 'string', format: 'date-time' },
          endsAt: { type: 'string', format: 'date-time' },
          partnerId: { type: 'string' },
          initiator: { type: 'boolean', description: 'This client is the designated WebRTC offer initiator.' }
        }
      },
      CallReadyEvent: {
        type: 'object', required: ['roomId', 'round'],
        properties: {
          roomId: { type: 'string' }, round: { type: 'integer', minimum: 1 },
          senderId: { type: 'string', description: 'Present in the server relay.' }
        }
      },
      CallDescriptionEvent: {
        type: 'object', required: ['roomId', 'round', 'body'],
        properties: {
          roomId: { type: 'string' }, round: { type: 'integer', minimum: 1 },
          senderId: { type: 'string', description: 'Present in the server relay.' },
          body: { type: 'object', required: ['type', 'sdp'], properties: {
            type: { type: 'string', enum: ['offer', 'answer'] }, sdp: { type: 'string' }
          } }
        }
      },
      CallIceEvent: {
        type: 'object', required: ['roomId', 'round', 'body'],
        properties: {
          roomId: { type: 'string' }, round: { type: 'integer', minimum: 1 },
          senderId: { type: 'string', description: 'Present in the server relay.' },
          body: { type: 'object', required: ['candidate'], properties: {
            candidate: { type: 'string', nullable: true },
            sdpMid: { type: 'string', nullable: true },
            sdpMLineIndex: { type: 'integer', nullable: true, minimum: 0, maximum: 65535 },
            usernameFragment: { type: 'string', nullable: true }
          } }
        }
      },
      CallErrorEvent: {
        type: 'object', required: ['code', 'message'],
        properties: { code: { type: 'string' }, message: { type: 'string' } }
      },
      MatchCreatedEvent: {
        type: 'object', required: ['roomId', 'userIds'],
        properties: {
          roomId: { type: 'string' },
          userIds: { type: 'array', minItems: 2, maxItems: 2, items: { type: 'string' } }
        }
      },
      RoomDTO: {
        type: 'object',
        description: 'Room model. Memberships are stored separately and room counts are capped at five per gender.',
        required: ['_id', 'poolId', 'roomNumber', 'maleCount', 'femaleCount', 'status'],
        properties: {
          _id: { type: 'string' },
          poolId: { type: 'string' },
          roomNumber: { type: 'integer' },
          maleCount: { type: 'integer', minimum: 0, maximum: 5 },
          femaleCount: { type: 'integer', minimum: 0, maximum: 5 },
          status: { type: 'string', enum: ['open', 'started', 'completed', 'closed'] },
          startedAt: { type: 'string', format: 'date-time', nullable: true },
          lastAnnouncedRound: { type: 'integer', minimum: 0, maximum: 5 },
          rounds: { type: 'array', items: { $ref: '#/components/schemas/RoomRoundDTO' } },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' }
        }
      }
    }
  }
};
