import { handleApiRequest, type ProxyEnv } from '../../server/proxy';

export const onRequest: PagesFunction<ProxyEnv> = async (context) => {
  return handleApiRequest(context.request, context.env);
};
