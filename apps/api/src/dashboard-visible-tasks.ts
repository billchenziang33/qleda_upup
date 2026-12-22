export const dashboardVisibleTasksSql = `
  SELECT *
  FROM tasks
  WHERE studentId IN (
    SELECT students.id
    FROM students
    INNER JOIN users ON users.id = students.teacherId AND users.role = 'teacher'
  )
  ORDER BY createdAt ASC
`;
