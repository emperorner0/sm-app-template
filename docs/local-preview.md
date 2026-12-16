# Local preview as your own gcloud login

Run the app on your computer against a real warehouse, reading BigQuery as
your own Google login through the gcloud CLI. Use it to build and design a
view on real data before you push a branch. It needs no app key, no
developer token and no hosted app.

It is for local development only:

- Only the development server accepts it. A build, a Worker, a preview deploy
  and the test runner refuse `SM_HOSTING=local-gcloud`, so it can never serve a
  deployment.
- Start it with `pnpm dev`, which binds to 127.0.0.1; requests with another host
  or origin are refused. Started another way, for example `next dev -H 0.0.0.0`,
  the development server also accepts it and could serve your network as your
  own gcloud login, so use `pnpm dev`.
- Every query runs with your own permissions, so it reads only what your login
  can read. Each query is capped at 1 GiB billed unless you set
  `BIGQUERY_MAX_BYTES_BILLED`.

The app only reads. Your login may be able to write; the app never sends a
write, and nothing here changes the warehouse.

## Set it up

1. Install the Google Cloud CLI and sign in: `gcloud auth login`. Check you can
   read the warehouse, for example
   `bq ls <data project>:sm_transformed_v2`.
2. Pick a project where your login can run query jobs (it can be the data
   project itself). Jobs and their bytes are billed there.
3. Put these lines in `.env.local` (git-ignored) instead of any other data
   settings; the app refuses a key, guard, store restriction or developer token
   alongside them:

   ```sh
   SM_HOSTING=local-gcloud
   BIGQUERY_JOB_PROJECT_ID=<project that runs your query jobs>
   BIGQUERY_LOCATION=US
   SM_DATA_PROJECT_ID=<warehouse project, such as sm-acme>
   SM_TRANSFORMED_DATASET_ID=sm_transformed_v2
   SM_METADATA_DATASET_ID=sm_metadata
   ```

   Experimental tables (`sm_experimental`) are found through the data
   dictionary, as in a hosted app.

4. Run `pnpm diagnose`. It checks your access, both datasets and the store
   roster.
5. Run `pnpm dev` and open http://127.0.0.1:3000.

`pnpm schema <relation>` also works in this mode.

## When it fails

- **Your gcloud login could not give an access token**: run
  `gcloud auth login` again, then reload.
- **The app cannot read this data**: your login lacks read access to the data
  project, or job access to `BIGQUERY_JOB_PROJECT_ID`.
- **SM_HOSTING=local-gcloud is only for the development server on your computer (`pnpm dev`)**: you ran a build, preview
  or test with it set. Remove it from that environment.

Remove the lines from `.env.local` to go back to sample data, `pnpm signin` or
your own app's configuration.
