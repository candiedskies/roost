# Maintaining the fork

Roost was derived from [Yuvomi at 6be16ce](https://github.com/ulsklyc/yuvomi/tree/6be16ce5b309c410fd7d1c7e079fc54bd3d0d81a). The standalone repository starts with a clean history. Keep [LICENSE](../LICENSE) and [NOTICE](../NOTICE) with distributions. See the [module audit](MODULE-AUDIT.md) for where the implementations differ.

## Review upstream changes

Review the [changelog](https://github.com/ulsklyc/yuvomi/blob/main/CHANGELOG.md) quarterly and review published security advisories when released. Check whether the affected behavior, dependency or asset actually ships in Roost. The databases and servers are not interchangeable.

If a source comparison is needed, add the reference remote once in a development clone:

```sh
git remote add upstream https://github.com/ulsklyc/yuvomi.git
git fetch --no-tags upstream main
```

Compare the relevant patch, port only applicable changes and keep attribution. Do not merge or rebase the upstream application onto Roost. Add a regression test for each port, run `npm run test:migrations` and `npm test`, then build the Docker image. Use a new numbered SQL file for any schema change. Never change an applied migration or open an upstream database with Roost.
