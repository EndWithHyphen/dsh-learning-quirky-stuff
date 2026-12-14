export function modelForRoute(models, route) {
  return route?.provider
    ? models.find(
        (model) =>
          model.provider === route.provider &&
          (model.id === route.model || (route.model === 'default' && model.configured)),
      )
    : models.find((model) => model.configured && !model.unavailable) ||
        models.find((model) => !model.unavailable);
}
